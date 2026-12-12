using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using ClubPass.Core.Protocol;
using Microsoft.Extensions.Logging;

namespace ClubPass.Core.Cameras;

/// <summary>
/// Kamera oqimini media serverga uzatish (relay). Har kamera uchun bitta ffmpeg jarayoni:
/// kameradan RTSP (TCP) → media serverga RTSP (TCP), H.264 bo'lsa qayta kodlamasdan (CPU deyarli sarflanmaydi),
/// boshqa format (H.265, MJPEG) — brauzer uchun H.264 ga o'giriladi.
///
/// Ishonchlilik:
///  - ijara (lease): server `camera.stream` ni qayta yubormasa oqim o'zi to'xtaydi (ko'ruvchi ketdi);
///  - ffmpeg yiqilsa (kamera qayta yoqildi, internet uzildi) — 2→30 s kutib qayta ishga tushadi;
///  - har urinishdan oldin RTSP tekshiruvi — xato aniq kod bilan panelga boradi;
///  - Windows'da ffmpeg Job Object'da: agent yopilsa jarayon ham yopiladi (yetim oqim qolmaydi).
/// </summary>
public sealed class CameraRelay
{
    private static readonly TimeSpan[] Backoff =
        [TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(30)];

    private readonly ILogger _log;
    private readonly Func<CameraStatusPayload, Task> _report;
    private readonly Func<string?> _ffmpegPath;
    private readonly Dictionary<string, Stream> _streams = new();
    private readonly object _lock = new();
    private readonly ChildProcessJob? _job = OperatingSystem.IsWindows() ? ChildProcessJob.TryCreate() : null;

    public CameraRelay(ILogger log, Func<CameraStatusPayload, Task> report, Func<string?>? ffmpegPath = null)
    {
        _log = log;
        _report = report;
        _ffmpegPath = ffmpegPath ?? FfmpegLocator.Find;
    }

    private sealed class Stream
    {
        public required CameraStreamPayload Payload;
        public DateTime LeaseUntil;
        public required CancellationTokenSource Cts;
        public Task? Loop;
    }

    /// <summary>Faol oqimlar soni (diagnostika)</summary>
    public int ActiveCount
    {
        get
        {
            lock (_lock) return _streams.Count;
        }
    }

    /// <summary>`camera.stream`: yangi oqim yoki ijarani uzaytirish. Manba/manzil o'zgarsa — qayta boshlanadi.</summary>
    public void Start(CameraStreamPayload p)
    {
        var until = DateTime.UtcNow.AddSeconds(p.LeaseSec);
        lock (_lock)
        {
            if (_streams.TryGetValue(p.CameraId, out var cur))
            {
                if (SameTarget(cur.Payload, p))
                {
                    cur.LeaseUntil = until;
                    cur.Payload = p;
                    return;
                }
                StopLocked(p.CameraId, report: false);
            }
            var s = new Stream { Payload = p, LeaseUntil = until, Cts = new CancellationTokenSource() };
            _streams[p.CameraId] = s;
            s.Loop = Task.Run(() => RunAsync(s));
        }
    }

    public void Stop(string cameraId)
    {
        lock (_lock) StopLocked(cameraId, report: true);
    }

    public void StopAll()
    {
        lock (_lock)
        {
            foreach (var id in _streams.Keys.ToList()) StopLocked(id, report: false);
        }
    }

    private void StopLocked(string cameraId, bool report)
    {
        if (!_streams.Remove(cameraId, out var s)) return;
        s.Cts.Cancel();
        if (report) _ = SafeReport(new CameraStatusPayload(cameraId, CameraState.Stopped));
    }

    internal static bool SameTarget(CameraStreamPayload a, CameraStreamPayload b) =>
        a.Host == b.Host && a.Port == b.Port && a.Path == b.Path && a.Username == b.Username &&
        a.Password == b.Password && a.PublishUrl == b.PublishUrl && a.Transcode == b.Transcode;

    private async Task RunAsync(Stream s)
    {
        var ct = s.Cts.Token;
        var id = s.Payload.CameraId;
        var attempt = 0;
        string? lastError = null;
        try
        {
            while (!ct.IsCancellationRequested && DateTime.UtcNow < s.LeaseUntil)
            {
                var p = s.Payload;
                var ffmpeg = _ffmpegPath();
                if (ffmpeg is null)
                {
                    await Report(lastError = CameraError.FfmpegMissing,
                        "Relay kompyuterda ffmpeg topilmadi — ClubPass agentini yangilang");
                    await WaitAsync(s, TimeSpan.FromSeconds(30), ct);
                    continue;
                }

                // Kamerani tekshirish: xato bo'lsa aniq kod (parol, yo'l, manzil)
                var probe = await RtspProbe.ProbeAsync(p.Host, p.Port, p.Path, p.Username, p.Password, ct);
                if (!probe.Ok)
                {
                    await Report(lastError = probe.Error ?? CameraError.Error, probe.Message);
                    await WaitAsync(s, Backoff[Math.Min(attempt++, Backoff.Length - 1)], ct);
                    continue;
                }

                await SafeReport(new CameraStatusPayload(id, CameraState.Starting, Codec: probe.Codec));
                var transcode = p.Transcode || probe.Codec != "H264";
                var started = DateTime.UtcNow;
                var (code, message) = await RunFfmpegAsync(ffmpeg, s, transcode, probe.Codec, ct);
                if (ct.IsCancellationRequested || DateTime.UtcNow >= s.LeaseUntil) break;

                // Uzoq ishlagan bo'lsa — vaqtinchalik uzilish, tez qayta urinamiz
                if (DateTime.UtcNow - started > TimeSpan.FromMinutes(1)) attempt = 0;
                await Report(lastError = code, message);
                await WaitAsync(s, Backoff[Math.Min(attempt++, Backoff.Length - 1)], ct);
            }
        }
        catch (OperationCanceledException)
        {
            // to'xtatildi
        }
        catch (Exception e)
        {
            _log.LogError(e, "Kamera {Id} relay xatosi", id);
        }
        finally
        {
            lock (_lock)
            {
                if (_streams.TryGetValue(id, out var cur) && cur == s) _streams.Remove(id);
            }
            if (!ct.IsCancellationRequested) await SafeReport(new CameraStatusPayload(id, CameraState.Stopped));
            _log.LogInformation("Kamera {Id}: oqim to'xtadi{Err}", id, lastError is null ? "" : " (" + lastError + ")");
        }

        Task Report(string code, string? msg)
        {
            _log.LogWarning("Kamera {Id}: {Code} {Message}", id, code, msg);
            return SafeReport(new CameraStatusPayload(id, CameraState.Error, code, msg));
        }
    }

    /// <summary>Kutish (ijara tugasa yoki to'xtatilsa erta chiqadi)</summary>
    private static async Task WaitAsync(Stream s, TimeSpan delay, CancellationToken ct)
    {
        var end = DateTime.UtcNow + delay;
        while (DateTime.UtcNow < end && DateTime.UtcNow < s.LeaseUntil)
            await Task.Delay(TimeSpan.FromMilliseconds(500), ct).ConfigureAwait(false);
    }

    private async Task<(string Code, string? Message)> RunFfmpegAsync(
        string ffmpeg, Stream s, bool transcode, string? codec, CancellationToken ct)
    {
        var p = s.Payload;
        var psi = new ProcessStartInfo(ffmpeg)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var a in FfmpegArgs.Build(p, transcode)) psi.ArgumentList.Add(a);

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
            // -progress: "frame=N" — kadrlar ketmoqda
            if (e.Data is { } line && line.StartsWith("frame=", StringComparison.Ordinal) &&
                int.TryParse(line.AsSpan(6), out var frames) && frames > 0 &&
                Interlocked.Exchange(ref live, 1) == 0)
            {
                _log.LogInformation("Kamera {Id}: jonli ({Mode})", p.CameraId, transcode ? "H.264 ga o'girilmoqda" : "to'g'ridan-to'g'ri");
                _ = SafeReport(new CameraStatusPayload(p.CameraId, CameraState.Live, Codec: codec));
            }
        };

        try
        {
            proc.Start();
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return (CameraError.FfmpegMissing, "ffmpeg ishga tushmadi: " + e.Message);
        }
        _job?.Add(proc);
        proc.BeginErrorReadLine();
        proc.BeginOutputReadLine();

        try
        {
            // Ijara tugaguncha yoki ffmpeg o'zi chiqquncha
            while (!proc.HasExited)
            {
                if (ct.IsCancellationRequested || DateTime.UtcNow >= s.LeaseUntil || !SameTarget(p, s.Payload)) break;
                await Task.Delay(TimeSpan.FromMilliseconds(500), CancellationToken.None).ConfigureAwait(false);
            }
        }
        finally
        {
            if (!proc.HasExited)
            {
                try
                {
                    // "q" — ffmpeg chiqishni toza yopadi; javob bermasa majburan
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
        return FfmpegErrors.Classify(lines, p.PublishUrl, proc.ExitCode);
    }

    private async Task SafeReport(CameraStatusPayload status)
    {
        try
        {
            await _report(status).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogDebug("Kamera holati yuborilmadi: {Message}", e.Message);
        }
    }

    /// <summary>Agent to'xtamoqda: barcha oqimlar yopiladi (Windows'da Job yopilishi ffmpeg'larni ham o'ldiradi)</summary>
    public void Shutdown()
    {
        StopAll();
        _job?.Dispose();
    }
}

/// <summary>ffmpeg argumentlari (jarayon qatorida — qobiqsiz, ArgumentList bilan)</summary>
public static class FfmpegArgs
{
    public static IReadOnlyList<string> Build(CameraStreamPayload p, bool transcode)
    {
        var args = new List<string>
        {
            "-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1",
            "-rtsp_transport", "tcp",
            // soket kutish (mikrosoniya): kamera javob bermay qolsa ffmpeg chiqadi va qayta ulanadi
            "-timeout", "10000000",
            "-fflags", "+genpts",
            "-i", SourceUrl(p),
            "-map", "0:v:0", "-an",
        };
        if (transcode)
        {
            args.AddRange([
                "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency",
                "-profile:v", "main", "-pix_fmt", "yuv420p",
                "-vf", "scale=-2:'min(720,ih)'", "-r", "15", "-g", "30",
                "-b:v", "1200k", "-maxrate", "1500k", "-bufsize", "3000k",
            ]);
        }
        else
        {
            args.AddRange(["-c:v", "copy"]);
        }
        args.AddRange(["-f", "rtsp", "-rtsp_transport", "tcp", p.PublishUrl]);
        return args;
    }

    /// <summary>rtsp://user:pass@host:port/path — login/parol URL-kodlanadi (@, : belgilari bo'lsa ham)</summary>
    public static string SourceUrl(CameraStreamPayload p)
    {
        var path = p.Path.StartsWith('/') ? p.Path : "/" + p.Path;
        var cred = string.IsNullOrEmpty(p.Username)
            ? ""
            : Uri.EscapeDataString(p.Username) + ":" + Uri.EscapeDataString(p.Password ?? "") + "@";
        return "rtsp://" + cred + p.Host + ":" + p.Port + path;
    }
}

/// <summary>ffmpeg xato chiqishidan <see cref="CameraError"/> kodi (parollar yashiriladi)</summary>
public static partial class FfmpegErrors
{
    public static (string Code, string? Message) Classify(IReadOnlyList<string> lines, string publishUrl, int exitCode)
    {
        var publishHost = Uri.TryCreate(publishUrl, UriKind.Absolute, out var u) ? u.Host + ":" + u.Port : "\0";
        foreach (var line in lines.Reverse())
        {
            var isOutput = line.Contains(publishHost, StringComparison.OrdinalIgnoreCase) || line.Contains("[out#", StringComparison.Ordinal);
            if (line.Contains("401", StringComparison.Ordinal) || line.Contains("Unauthorized", StringComparison.OrdinalIgnoreCase))
                return isOutput
                    ? (CameraError.PublishFailed, "Media server oqimni qabul qilmadi (ruxsat yo'q)")
                    : (CameraError.AuthFailed, "Login yoki parol noto'g'ri");
            if (line.Contains("404", StringComparison.Ordinal) && !isOutput)
                return (CameraError.NotFound, "RTSP yo'li topilmadi");
            if (NetworkError().IsMatch(line))
                return isOutput
                    ? (CameraError.PublishFailed, "Media serverga ulanib bo'lmadi: " + Redact(line))
                    : (CameraError.Unreachable, "Kameraga ulanib bo'lmadi: " + Redact(line));
            if (line.Contains("Unknown encoder", StringComparison.Ordinal) || line.Contains("Decoder", StringComparison.Ordinal))
                return (CameraError.Unsupported, Redact(line));
        }
        var last = lines.Count > 0 ? Redact(lines[^1]) : "ffmpeg chiqdi (kod " + exitCode + ")";
        return (CameraError.Error, last.Length > 280 ? last[..280] : last);
    }

    /// <summary>URL'dagi login/parol va tokenlarni yashiradi</summary>
    public static string Redact(string s) => Credentials().Replace(s, "${scheme}***@");

    [GeneratedRegex(@"(?<scheme>rtsps?://)[^\s/@]+@", RegexOptions.IgnoreCase)]
    private static partial Regex Credentials();

    [GeneratedRegex(@"Connection refused|timed out|No route to host|Network is unreachable|Connection reset|Broken pipe|Host is unreachable|Name or service not known|Failed to resolve", RegexOptions.IgnoreCase)]
    private static partial Regex NetworkError();
}

/// <summary>ffmpeg: CLUBPASS_FFMPEG → agent yonida (ffmpeg.exe, tools/) → PATH</summary>
public static class FfmpegLocator
{
    public static string? Find()
    {
        var exe = OperatingSystem.IsWindows() ? "ffmpeg.exe" : "ffmpeg";
        var env = Environment.GetEnvironmentVariable("CLUBPASS_FFMPEG");
        if (!string.IsNullOrWhiteSpace(env) && File.Exists(env)) return env;
        foreach (var dir in new[] { AppContext.BaseDirectory, Path.Combine(AppContext.BaseDirectory, "tools") })
        {
            var p = Path.Combine(dir, exe);
            if (File.Exists(p)) return p;
        }
        var path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                var p = Path.Combine(dir.Trim('"'), exe);
                if (File.Exists(p)) return p;
            }
            catch (ArgumentException)
            {
            }
        }
        // macOS Homebrew (dev): PATH xizmat muhitida bo'lmasligi mumkin
        foreach (var p in new[] { "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg" })
            if (!OperatingSystem.IsWindows() && File.Exists(p)) return p;
        return null;
    }
}

/// <summary>Windows Job Object: agent jarayoni yopilsa ichidagi ffmpeg'lar ham yopiladi</summary>
internal sealed class ChildProcessJob : IDisposable
{
    private readonly IntPtr _handle;

    private ChildProcessJob(IntPtr handle) => _handle = handle;

    public static ChildProcessJob? TryCreate()
    {
        if (!OperatingSystem.IsWindows()) return null;
        var h = CreateJobObject(IntPtr.Zero, null);
        if (h == IntPtr.Zero) return null;
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            BasicLimitInformation = new JOBOBJECT_BASIC_LIMIT_INFORMATION { LimitFlags = 0x2000 }, // KILL_ON_JOB_CLOSE
        };
        var size = Marshal.SizeOf<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>();
        var ptr = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(info, ptr, false);
            if (!SetInformationJobObject(h, 9 /* ExtendedLimitInformation */, ptr, (uint)size))
            {
                CloseHandle(h);
                return null;
            }
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
        return new ChildProcessJob(h);
    }

    public void Add(Process p)
    {
        try
        {
            AssignProcessToJobObject(_handle, p.Handle);
        }
        catch (InvalidOperationException)
        {
            // jarayon allaqachon chiqqan
        }
    }

    public void Dispose() => CloseHandle(_handle);

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", EntryPoint = "CreateJobObjectW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attrs, string? name);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseHandle(IntPtr handle);
}
