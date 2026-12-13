using System.Diagnostics;
using ClubPass.Core.Cameras;
using ClubPass.Core.Protocol;
using Microsoft.Extensions.Logging;

namespace ClubPass.Core.Screen;

/// <summary>
/// Ekranni media serverga uzatish (admin jonli ko'rishi). Shell ichida — foydalanuvchi sessiyasida —
/// ishlaydi: xizmat (session 0) foydalanuvchi ekranini ko'ra olmaydi.
///
///  - ijara: server `pc.screenStream`ni qayta yubormasa oqim o'zi to'xtaydi (panel yopilgan);
///  - ffmpeg yiqilsa 2→10 s kutib qayta ishga tushadi;
///  - boshqaruv (`pc.input`) faqat oxirgi buyruqda Control=true va ijara amal qilayotganda.
/// </summary>
public sealed class ScreenStreamer : IDisposable
{
    private static readonly TimeSpan[] Backoff =
        [TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10)];

    private readonly ILogger _log;
    private readonly Func<AgentScreenStatusPayload, Task> _report;
    private readonly Func<string?> _ffmpegPath;
    private readonly Func<DateTime> _now;
    private readonly object _lock = new();
    private readonly ChildProcessJob? _job = OperatingSystem.IsWindows() ? ChildProcessJob.TryCreate() : null;

    private PcScreenStreamPayload? _payload;
    private DateTime _leaseUntil;
    private CancellationTokenSource? _cts;
    private bool _active;
    private bool _control;

    public ScreenStreamer(
        ILogger log,
        Func<AgentScreenStatusPayload, Task> report,
        Func<string?>? ffmpegPath = null,
        Func<DateTime>? now = null)
    {
        _log = log;
        _report = report;
        _ffmpegPath = ffmpegPath ?? FfmpegLocator.Find;
        _now = now ?? (() => DateTime.UtcNow);
    }

    /// <summary>(oqim faolmi, boshqaruv ruxsat etilganmi) — ekrandagi "Admin ko'ryapti" belgisi uchun</summary>
    public event Action<bool, bool>? StateChanged;

    /// <summary>Kiritish hodisalarini bajarish mumkinmi (ijara + Control)</summary>
    public bool ControlAllowed
    {
        get
        {
            lock (_lock) return _payload is { Control: true } && _now() < _leaseUntil;
        }
    }

    public bool Active
    {
        get
        {
            lock (_lock) return _payload is not null && _now() < _leaseUntil;
        }
    }

    /// <summary>`pc.screenStream`: yangi oqim yoki ijarani uzaytirish. Manzil/sifat o'zgarsa qayta boshlanadi.</summary>
    public void Start(PcScreenStreamPayload p)
    {
        ArgumentNullException.ThrowIfNull(p);
        if (!IsValid(p)) return;
        lock (_lock)
        {
            var restart = _payload is null || _cts is null || !SameTarget(_payload, p);
            _payload = p;
            _leaseUntil = _now().AddSeconds(Math.Clamp(p.LeaseSec, 5, 300));
            if (restart)
            {
                _cts?.Cancel();
                var cts = new CancellationTokenSource();
                _cts = cts;
                _ = Task.Run(() => RunAsync(p, cts));
            }
        }
        Notify(true, p.Control);
    }

    public void Stop()
    {
        lock (_lock)
        {
            _payload = null;
            _cts?.Cancel();
            _cts = null;
        }
        Notify(false, false);
    }

    /// <summary>Faqat media serverga RTSP — boshqa sxema yoki juda katta qiymatlar rad etiladi</summary>
    internal static bool IsValid(PcScreenStreamPayload p) =>
        Uri.TryCreate(p.PublishUrl, UriKind.Absolute, out var u) &&
        (u.Scheme == "rtsp" || u.Scheme == "rtsps") &&
        p.Fps is >= 1 and <= 30 && p.MaxWidth is >= 320 and <= 3840;

    internal static bool SameTarget(PcScreenStreamPayload a, PcScreenStreamPayload b) =>
        a.PublishUrl == b.PublishUrl && a.Fps == b.Fps && a.MaxWidth == b.MaxWidth;

    private void Notify(bool active, bool control)
    {
        lock (_lock)
        {
            if (_active == active && _control == control) return;
            _active = active;
            _control = control;
        }
        try
        {
            StateChanged?.Invoke(active, control);
        }
        catch (Exception e)
        {
            _log.LogDebug("Ekran belgisi yangilanmadi: {Message}", e.Message);
        }
    }

    private bool LeaseAlive(CancellationTokenSource cts)
    {
        lock (_lock) return !cts.IsCancellationRequested && _cts == cts && _now() < _leaseUntil;
    }

    private async Task RunAsync(PcScreenStreamPayload p, CancellationTokenSource cts)
    {
        var ct = cts.Token;
        var attempt = 0;
        try
        {
            while (LeaseAlive(cts))
            {
                var ffmpeg = _ffmpegPath();
                if (ffmpeg is null)
                {
                    await Report(ScreenState.Error, ScreenError.FfmpegMissing, "ffmpeg topilmadi — ClubPass agentini yangilang");
                    await WaitAsync(cts, TimeSpan.FromSeconds(10));
                    continue;
                }
                await Report(ScreenState.Starting);
                var started = _now();
                var (code, message) = await RunFfmpegAsync(ffmpeg, p, cts);
                if (!LeaseAlive(cts)) break;
                if (_now() - started > TimeSpan.FromMinutes(1)) attempt = 0;
                await Report(ScreenState.Error, code, message);
                await WaitAsync(cts, Backoff[Math.Min(attempt++, Backoff.Length - 1)]);
            }
        }
        catch (OperationCanceledException)
        {
            // to'xtatildi
        }
        catch (Exception e)
        {
            _log.LogError(e, "Ekran oqimi xatosi");
        }
        finally
        {
            var mine = false;
            lock (_lock)
            {
                if (_cts == cts)
                {
                    _cts = null;
                    _payload = null;
                    mine = true;
                }
            }
            // Yangi oqim o'rnini egallagan bo'lsa (sifat/manzil o'zgardi) — "to'xtadi" yuborilmaydi
            if (mine)
            {
                Notify(false, false);
                await Report(ScreenState.Stopped);
                _log.LogInformation("Ekran oqimi to'xtadi");
            }
        }
        cts.Dispose();
    }

    private async Task WaitAsync(CancellationTokenSource cts, TimeSpan delay)
    {
        var end = _now() + delay;
        while (_now() < end && LeaseAlive(cts))
            await Task.Delay(TimeSpan.FromMilliseconds(300), cts.Token).ConfigureAwait(false);
    }

    private async Task<(string Code, string? Message)> RunFfmpegAsync(
        string ffmpeg, PcScreenStreamPayload p, CancellationTokenSource cts)
    {
        var psi = new ProcessStartInfo(ffmpeg)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var a in ScreenArgs.Build(p)) psi.ArgumentList.Add(a);

        using var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
        var errors = new List<string>();
        var live = 0;
        proc.ErrorDataReceived += (_, e) =>
        {
            if (string.IsNullOrWhiteSpace(e.Data)) return;
            lock (errors)
            {
                errors.Add(e.Data);
                if (errors.Count > 20) errors.RemoveAt(0);
            }
        };
        proc.OutputDataReceived += (_, e) =>
        {
            if (e.Data is { } line && line.StartsWith("frame=", StringComparison.Ordinal) &&
                int.TryParse(line.AsSpan(6), out var frames) && frames > 0 &&
                Interlocked.Exchange(ref live, 1) == 0)
            {
                _log.LogInformation("Ekran oqimi jonli");
                _ = Report(ScreenState.Live);
            }
        };

        try
        {
            proc.Start();
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return (ScreenError.FfmpegMissing, "ffmpeg ishga tushmadi: " + e.Message);
        }
        _job?.Add(proc);
        proc.BeginErrorReadLine();
        proc.BeginOutputReadLine();

        try
        {
            while (!proc.HasExited && LeaseAlive(cts))
                await Task.Delay(TimeSpan.FromMilliseconds(300), CancellationToken.None).ConfigureAwait(false);
        }
        finally
        {
            if (!proc.HasExited)
            {
                try
                {
                    await proc.StandardInput.WriteAsync("q").ConfigureAwait(false);
                    await proc.StandardInput.FlushAsync(CancellationToken.None).ConfigureAwait(false);
                }
                catch (IOException)
                {
                }
                if (!proc.WaitForExit(2000))
                {
                    try
                    {
                        proc.Kill(entireProcessTree: true);
                    }
                    catch (InvalidOperationException)
                    {
                    }
                }
            }
        }

        string[] lines;
        lock (errors) lines = errors.ToArray();
        var (code, message) = FfmpegErrors.Classify(lines, p.PublishUrl, proc.HasExited ? proc.ExitCode : -1);
        return (code == CameraError.PublishFailed ? ScreenError.PublishFailed : ScreenError.Capture, message);
    }

    private async Task Report(string state, string? error = null, string? message = null)
    {
        if (error is not null) _log.LogWarning("Ekran oqimi: {Code} {Message}", error, message);
        try
        {
            await _report(new AgentScreenStatusPayload(state, error, message)).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogDebug("Ekran holati yuborilmadi: {Message}", e.Message);
        }
    }

    public void Dispose()
    {
        Stop();
        _job?.Dispose();
    }
}

/// <summary>ffmpeg argumentlari: ekranni yozish → H.264 (past kechikish) → RTSP</summary>
public static class ScreenArgs
{
    public static IReadOnlyList<string> Build(PcScreenStreamPayload p, bool? windows = null)
    {
        var fps = Math.Clamp(p.Fps, 1, 30).ToString(System.Globalization.CultureInfo.InvariantCulture);
        var maxW = Math.Clamp(p.MaxWidth, 320, 3840).ToString(System.Globalization.CultureInfo.InvariantCulture);
        var args = new List<string> { "-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1" };
        if (windows ?? OperatingSystem.IsWindows())
        {
            // Butun virtual ish stoli (barcha monitorlar) — panel koordinatalari ham shunga nisbatan
            args.AddRange(["-f", "gdigrab", "-framerate", fps, "-draw_mouse", "1", "-i", "desktop"]);
        }
        else
        {
            // Dev (macOS): birinchi ekran
            args.AddRange(["-f", "avfoundation", "-framerate", fps, "-capture_cursor", "1", "-i", "1:none"]);
        }
        args.AddRange([
            "-an",
            "-vf", "scale='trunc(min(" + maxW + ",iw)/2)*2':-2,format=yuv420p",
            "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency",
            "-profile:v", "main", "-bf", "0", "-g", (Math.Clamp(p.Fps, 1, 30) * 2).ToString(System.Globalization.CultureInfo.InvariantCulture),
            "-b:v", "2500k", "-maxrate", "3000k", "-bufsize", "1500k",
            "-f", "rtsp", "-rtsp_transport", "tcp", p.PublishUrl,
        ]);
        return args;
    }
}
