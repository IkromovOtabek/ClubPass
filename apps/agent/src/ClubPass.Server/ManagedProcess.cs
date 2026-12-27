using System.Diagnostics;
using System.Net.Sockets;
using System.Runtime.InteropServices;

namespace ClubPass.Server;

/// <summary>Jarayonni ishga tushiradi, chiqishini logga yozadi, yiqilsa qayta ko'taradi (1 → 30 s kutish bilan).</summary>
internal sealed class ManagedProcess(ProcessSpec spec, string logDir, ILogger log) : IAsyncDisposable
{
    private static readonly TimeSpan MaxBackoff = TimeSpan.FromSeconds(30);

    private readonly CancellationTokenSource _stop = new();
    private Task _loop = Task.CompletedTask;

    public string Name => spec.Name;

    public void Start() => _loop = Task.Run(LoopAsync);

    private async Task LoopAsync()
    {
        var backoff = TimeSpan.FromSeconds(1);
        while (!_stop.IsCancellationRequested)
        {
            var started = Stopwatch.StartNew();
            try
            {
                var code = await RunOnceAsync(spec, logDir, _stop.Token);
                log.LogWarning("{Name} to'xtadi (kod {Code}) — qayta ishga tushiriladi", spec.Name, code);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception e)
            {
                log.LogError("{Name} ishga tushmadi: {Message}", spec.Name, e.Message);
            }
            // Bir daqiqa ishlagan bo'lsa — bu yangi hodisa, kutish boshidan
            if (started.Elapsed > TimeSpan.FromMinutes(1)) backoff = TimeSpan.FromSeconds(1);
            try
            {
                await Task.Delay(backoff, _stop.Token);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            backoff = TimeSpan.FromTicks(Math.Min(backoff.Ticks * 2, MaxBackoff.Ticks));
        }
    }

    /// <summary>Jarayon tugashini kutadi; bekor qilinsa butun daraxti bilan to'xtatiladi.</summary>
    public static async Task<int> RunOnceAsync(ProcessSpec spec, string logDir, CancellationToken ct)
    {
        var info = new ProcessStartInfo(spec.File)
        {
            WorkingDirectory = spec.WorkDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        foreach (var a in spec.Args) info.ArgumentList.Add(a);
        foreach (var (k, v) in spec.Env) info.Environment[k] = v;

        await using var output = new RollingLog(Path.Combine(logDir, spec.Name + ".log"));
        using var process = new Process { StartInfo = info };
        process.OutputDataReceived += (_, e) => output.Write(e.Data);
        process.ErrorDataReceived += (_, e) => output.Write(e.Data);
        process.Start();
        ChildJob.Add(process);
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        try
        {
            await process.WaitForExitAsync(ct);
            return process.ExitCode;
        }
        catch (OperationCanceledException)
        {
            await TerminateAsync(process);
            throw;
        }
    }

    private static async Task TerminateAsync(Process process)
    {
        try
        {
            // Unix'da avval yumshoq; Windows xizmatida konsol signali yo'q — darhol to'xtatiladi
            // (Postgres alohida xizmat, Garnet AOF'ni har soniyada yozadi)
            if (!OperatingSystem.IsWindows() && Kill(process.Id, 15) == 0)
            {
                using var soft = new CancellationTokenSource(TimeSpan.FromSeconds(8));
                try
                {
                    await process.WaitForExitAsync(soft.Token);
                    return;
                }
                catch (OperationCanceledException)
                {
                    // majburan
                }
            }
            process.Kill(entireProcessTree: true);
            using var hard = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            await process.WaitForExitAsync(hard.Token);
        }
        catch (Exception e) when (e is InvalidOperationException or OperationCanceledException or System.ComponentModel.Win32Exception)
        {
            // allaqachon tugagan
        }
    }

    [DllImport("libc", EntryPoint = "kill")]
    private static extern int Kill(int pid, int signal);

    public static async Task WaitPortAsync(int port, CancellationToken ct)
    {
        while (true)
        {
            try
            {
                using var tcp = new TcpClient();
                await tcp.ConnectAsync("127.0.0.1", port, ct);
                return;
            }
            catch (SocketException)
            {
                await Task.Delay(500, ct);
            }
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        await _loop;
        _stop.Dispose();
    }
}
