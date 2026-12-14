using System.Diagnostics;
using System.Security.Principal;

namespace ClubPass.Service;

/// <summary>
/// ClubPass.Shell'ni faol foydalanuvchi sessiyasida ushlab turadi: yopilsa yoki o'ldirilsa darhol
/// qayta ochadi, foydalanuvchi almashsa yangi sessiyada ochadi. Har ishga tushirishda shu
/// foydalanuvchi uchun tizim siyosatlarini (Task Manager) qo'llaydi.
/// </summary>
internal sealed class ShellWatchdog(ILogger<ShellWatchdog> log, SystemPolicy policy)
{
    private Process? _shell;
    private uint _shellSession = Native.NoSession;
    private DateTime _shellStartedUtc;

    /// <summary>Shell shundan tezroq yopilsa (masalan, sessiya yopilayotganda) qayta ochishdan oldin kutiladi</summary>
    private static readonly TimeSpan CrashWindow = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan CrashBackoff = TimeSpan.FromSeconds(2);

    public static string ShellPath => Path.Combine(AppContext.BaseDirectory, "ClubPass.Shell.exe");

    /// <summary>Faol foydalanuvchi sessiyasi (yo'q bo'lsa 0) — jarayonlarni yopishda kerak</summary>
    public int ActiveSessionId => _shellSession == Native.NoSession ? 0 : (int)_shellSession;

    public async Task RunAsync(CancellationToken ct)
    {
        if (!File.Exists(ShellPath))
        {
            log.LogError("ClubPass.Shell.exe topilmadi: {Path}", ShellPath);
            return;
        }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                EnsureRunning();
            }
            catch (Exception e)
            {
                log.LogWarning("Shell'ni ochib bo'lmadi: {Message}", e.Message);
            }

            // Shell yopilishini yoki 1 s ni kutamiz (sessiya almashishini ham tekshirish uchun)
            var exited = _shell is { } p ? p.WaitForExitAsync(ct) : Task.CompletedTask;
            try
            {
                await Task.WhenAny(exited, Task.Delay(TimeSpan.FromSeconds(1), ct));
                // Darhol yiqilgan Shell (Windows'dan chiqish/o'chirish paytida 0xC000026B) — to'xtovsiz
                // qayta ochish bo'roni bo'lmasin
                if (_shell is { HasExited: true } && DateTime.UtcNow - _shellStartedUtc < CrashWindow)
                {
                    await Task.Delay(CrashBackoff, ct);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private void ApplyPolicy(IntPtr userToken)
    {
        using var identity = new WindowsIdentity(userToken);
        policy.ApplyForUser(identity.User?.Value, Native.IsAdministrator(userToken, identity), ShellPath);
    }

    /// <summary>
    /// Sessiyadagi `ClubPass.Shell` nomli jarayonlardan faqat o'rnatish papkasidagisi qabul qilinadi.
    /// Nomni o'g'irlagan begona dastur (qulfni chetlab o'tish, `Local\ClubPass.Shell` mutex'ini egallash) yopiladi.
    /// </summary>
    private Process? FindGenuineShell(uint session)
    {
        Process? genuine = null;
        foreach (var p in Process.GetProcessesByName("ClubPass.Shell"))
        {
            if (p.SessionId != (int)session)
            {
                p.Dispose();
                continue;
            }
            var path = ProcessSnapshot.ImagePath((uint)p.Id);
            if (genuine is null && Core.Processes.ProcessPolicy.IsGenuineShell(path, ShellPath))
            {
                genuine = p;
                continue;
            }
            if (path is not null && !Core.Processes.ProcessPolicy.IsGenuineShell(path, ShellPath))
            {
                log.LogWarning("Soxta Shell yopildi: PID {Pid}, {Path}", p.Id, path);
                try
                {
                    p.Kill(entireProcessTree: true);
                }
                catch (Exception)
                {
                    // allaqachon yopilgan
                }
            }
            p.Dispose();
        }
        return genuine;
    }

    private void EnsureRunning()
    {
        var token = Native.ActiveUserToken(out var session);
        if (token is not { } userToken)
        {
            // Hech kim kirmagan (yoki sessiya almashmoqda) — kutamiz
            return;
        }
        try
        {
            if (_shell is { HasExited: false } && _shellSession == session) return;

            // Mijoz akkauntida Shell Windows qobig'i sifatida (Winlogon) o'zi ochilgan bo'lishi mumkin — o'shani kuzatamiz
            var existing = FindGenuineShell(session);
            if (existing is not null)
            {
                _shell = existing;
                _shellSession = session;
                ApplyPolicy(userToken);
                log.LogInformation("Ishlab turgan Shell kuzatuvga olindi: PID {Pid}", existing.Id);
                return;
            }
            if (_shell is { HasExited: false })
            {
                // Foydalanuvchi almashdi: eski sessiyadagi Shell yopiladi
                _shell.Kill();
            }
            if (_shell is { HasExited: true })
            {
                log.LogWarning("Shell yopildi (kod {Code}) — qayta ochilmoqda", _shell.ExitCode);
            }

            ApplyPolicy(userToken);

            var pid = Native.StartAsUser(userToken, ShellPath, null);
            _shell = Process.GetProcessById(pid);
            _shellSession = session;
            _shellStartedUtc = DateTime.UtcNow;
            log.LogInformation("Shell ochildi: PID {Pid}, sessiya {Session}", pid, session);
        }
        finally
        {
            Native.CloseHandle(userToken);
        }
    }
}
