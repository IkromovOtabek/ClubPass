using System.Security.Cryptography;
using ClubPass.Core.Protocol;
using Microsoft.Extensions.Logging;

namespace ClubPass.Core.Update;

/// <summary>Yuklangan arxiv xeshi server aytganiga mos emas — o'rnatilmaydi</summary>
public sealed class UpdateHashMismatchException(string expected, string actual)
    : Exception($"Arxiv xeshi mos emas (kutilgan {Short(expected)}…, olingan {Short(actual)}…)")
{
    private static string Short(string h) => h.Length > 12 ? h[..12] : h;
}

/// <summary>
/// Masofadan yangilash (`pc.agentUpdate`): faqat yangiroq versiya; mijoz o'tirgan paytda kutadi;
/// arxivni serverdan yuklab sha256'ni tekshiradi; o'rnatishni xizmat beradigan <c>install</c> bajaradi
/// (Windows'da upgrade.ps1 — xizmatni to'xtatib fayllarni almashtiradi). Bir vaqtda bitta yangilanish.
/// </summary>
public sealed class AgentUpdater
{
    /// <summary>Arxiv chegarasi (hozirgi ~100 MB)</summary>
    public const long MaxBytes = 400L * 1024 * 1024;

    private readonly string _serverUrl;
    private readonly string _currentVersion;
    private readonly string _workDir;
    private readonly Func<bool> _busy;
    private readonly Func<string, string, CancellationToken, Task> _install;
    private readonly Func<AgentUpdateStatusPayload, Task> _report;
    private readonly ILogger _log;
    private readonly HttpMessageHandler? _handler;
    private readonly TimeSpan _busyPoll;
    private int _running;

    /// <param name="busy">true — kompyuter band (sessiya, texnik rejim): o'rnatish kutadi</param>
    /// <param name="install">(zip yo'li, versiya) — arxivni ochib o'rnatishni boshlaydi</param>
    public AgentUpdater(
        string serverUrl,
        string currentVersion,
        string workDir,
        Func<bool> busy,
        Func<string, string, CancellationToken, Task> install,
        Func<AgentUpdateStatusPayload, Task> report,
        ILogger log,
        HttpMessageHandler? handler = null,
        TimeSpan? busyPoll = null)
    {
        _serverUrl = serverUrl.TrimEnd('/');
        _currentVersion = currentVersion;
        _workDir = workDir;
        _busy = busy;
        _install = install;
        _report = report;
        _log = log;
        _handler = handler;
        _busyPoll = busyPoll ?? TimeSpan.FromSeconds(30);
    }

    /// <summary>target joriy versiyadan yangiroqmi ("0.1.10" &gt; "0.1.9"); noto'g'ri satr — yo'q</summary>
    public static bool IsNewer(string target, string current)
    {
        if (!TryParse(target, out var t)) return false;
        return !TryParse(current, out var c) || t > c;
    }

    private static bool TryParse(string? v, out Version version)
    {
        version = new Version(0, 0, 0);
        var parts = (v ?? "").Trim().Split('.');
        if (parts.Length < 3) return false;
        if (!int.TryParse(parts[0], out var a) || !int.TryParse(parts[1], out var b) || !int.TryParse(parts[2], out var d))
            return false;
        version = new Version(a, b, d);
        return true;
    }

    /// <summary>Server buyrug'i: fon oqimida bajariladi; boshqasi ishlayotgan bo'lsa e'tiborsiz</summary>
    public Task? Request(PcAgentUpdatePayload p, CancellationToken ct)
    {
        if (!IsNewer(p.Version, _currentVersion))
        {
            _log.LogInformation("Yangilanish {Version} o'tkazib yuborildi: joriy {Current}", p.Version, _currentVersion);
            return null;
        }
        if (Interlocked.Exchange(ref _running, 1) == 1) return null;
        return Task.Run(async () =>
        {
            try
            {
                await RunAsync(p, ct).ConfigureAwait(false);
            }
            finally
            {
                Interlocked.Exchange(ref _running, 0);
            }
        }, ct);
    }

    private async Task RunAsync(PcAgentUpdatePayload p, CancellationToken ct)
    {
        var zip = Path.Combine(_workDir, $"agent-{p.Version}.zip");
        try
        {
            if (_busy())
            {
                await ReportAsync(p.Version, AgentUpdateState.Waiting).ConfigureAwait(false);
                while (_busy()) await Task.Delay(_busyPoll, ct).ConfigureAwait(false);
            }
            await ReportAsync(p.Version, AgentUpdateState.Downloading).ConfigureAwait(false);
            Directory.CreateDirectory(_workDir);
            using (var http = _handler is null ? new HttpClient() : new HttpClient(_handler, disposeHandler: false))
            {
                http.Timeout = TimeSpan.FromMinutes(20);
                await DownloadVerifiedAsync(http, new Uri(_serverUrl + "/app/agent/download"), p.Sha256, zip, MaxBytes, ct)
                    .ConfigureAwait(false);
            }
            // Yuklash paytida mijoz o'tirgan bo'lishi mumkin
            while (_busy()) await Task.Delay(_busyPoll, ct).ConfigureAwait(false);
            await ReportAsync(p.Version, AgentUpdateState.Installing).ConfigureAwait(false);
            _log.LogWarning("Agent {Version} versiyasiga yangilanmoqda", p.Version);
            await _install(zip, p.Version, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // xizmat to'xtadi
        }
        catch (Exception e)
        {
            _log.LogWarning("Yangilanish {Version} bajarilmadi: {Message}", p.Version, e.Message);
            TryDelete(zip);
            await ReportAsync(p.Version, AgentUpdateState.Failed, Clip(e.Message, 300)).ConfigureAwait(false);
        }
    }

    /// <summary>Faylni yuklab, sha256'ni tekshiradi; mos kelmasa o'chirib, xato otadi</summary>
    public static async Task DownloadVerifiedAsync(
        HttpClient http, Uri url, string expectedSha256, string dest, long maxBytes, CancellationToken ct)
    {
        var expected = expectedSha256.Trim().ToLowerInvariant();
        var part = dest + ".part";
        using (var res = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false))
        {
            res.EnsureSuccessStatusCode();
            if (res.Content.Headers.ContentLength is > 0 and var len && len > maxBytes)
                throw new InvalidDataException($"Arxiv juda katta: {len} bayt");
            using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            await using (var input = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false))
            await using (var output = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                var buf = new byte[81920];
                long total = 0;
                int n;
                while ((n = await input.ReadAsync(buf, ct).ConfigureAwait(false)) > 0)
                {
                    total += n;
                    if (total > maxBytes) throw new InvalidDataException("Arxiv juda katta");
                    sha.AppendData(buf, 0, n);
                    await output.WriteAsync(buf.AsMemory(0, n), ct).ConfigureAwait(false);
                }
            }
            var actual = Convert.ToHexString(sha.GetHashAndReset()).ToLowerInvariant();
            if (actual != expected)
            {
                TryDelete(part);
                throw new UpdateHashMismatchException(expected, actual);
            }
        }
        File.Move(part, dest, overwrite: true);
    }

    private async Task ReportAsync(string version, string state, string? error = null)
    {
        try
        {
            await _report(new AgentUpdateStatusPayload(version, state, error)).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogDebug("Yangilanish holati yuborilmadi: {Message}", e.Message);
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
            if (File.Exists(path + ".part")) File.Delete(path + ".part");
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }

    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max];
}
