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
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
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
            if (_shell is { HasExited: false })
            {
                // Foydalanuvchi almashdi: eski sessiyadagi Shell yopiladi
                _shell.Kill();
            }
            if (_shell is { HasExited: true })
            {
                log.LogWarning("Shell yopildi (kod {Code}) — qayta ochilmoqda", _shell.ExitCode);
            }

            using (var identity = new WindowsIdentity(userToken))
            {
                policy.ApplyForUser(identity.User?.Value);
            }

            var pid = Native.StartAsUser(userToken, ShellPath, null);
            _shell = Process.GetProcessById(pid);
            _shellSession = session;
            log.LogInformation("Shell ochildi: PID {Pid}, sessiya {Session}", pid, session);
        }
        finally
        {
            Native.CloseHandle(userToken);
        }
    }
}
