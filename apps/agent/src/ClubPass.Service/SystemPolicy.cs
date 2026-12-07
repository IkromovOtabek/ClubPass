using System.Diagnostics;
using ClubPass.Core.Processes;
using Microsoft.Win32;

namespace ClubPass.Service;

/// <summary>
/// Tizim darajasidagi himoya: foydalanuvchi uchun Task Manager va Ctrl+Alt+Del menyusidagi
/// xavfli bandlarni o'chiradi (Ctrl+Alt+Del'ni dastur bloklay olmaydi — Windows qoidasi), sessiya
/// tugaganda o'yin jarayonlarini yopadi, qayta yuklaydi.
/// </summary>
internal sealed class SystemPolicy(ILogger<SystemPolicy> log)
{
    private const string PoliciesKey = @"Software\Microsoft\Windows\CurrentVersion\Policies\System";

    private const string WinlogonKey = @"Software\Microsoft\Windows NT\CurrentVersion\Winlogon";

    private static readonly string[] UserPolicies = ["DisableTaskMgr", "DisableLockWorkstation", "DisableChangePassword"];

    private string? _userSid;
    private bool _techMode;

    /// <summary>
    /// Shell ochilganda. Oddiy (mijoz) foydalanuvchi uchun: siyosatlar yoqiladi va keyingi kirishdan
    /// boshlab Windows ish stoli (explorer) o'rniga ClubPass Shell ochiladi. Administrator uchun —
    /// hech narsa o'zgarmaydi (oldin qo'yilgan bo'lsa olib tashlanadi).
    /// </summary>
    public void ApplyForUser(string? sid, bool isAdministrator, string shellPath)
    {
        if (sid is null) return;
        if (isAdministrator)
        {
            if (_userSid == sid) _userSid = null;
            RemoveForSid(sid);
            return;
        }
        _userSid = sid;
        SetUserPolicies(enabled: !_techMode);
        try
        {
            using var key = Registry.Users.CreateSubKey(sid + "\\" + WinlogonKey, writable: true);
            if (!string.Equals(key.GetValue("Shell") as string, shellPath, StringComparison.OrdinalIgnoreCase))
            {
                key.SetValue("Shell", shellPath, RegistryValueKind.String);
                log.LogInformation("Mijoz akkaunti ({Sid}) uchun ish stoli ClubPass Shell'ga almashtirildi", sid);
            }
        }
        catch (Exception e)
        {
            log.LogError("Ish stolini almashtirib bo'lmadi ({Sid}): {Message}", sid, e.Message);
        }
    }

    /// <summary>Texnik rejimda Task Manager kerak bo'lishi mumkin — vaqtincha ruxsat beriladi.</summary>
    public void SetTechMode(bool techMode)
    {
        if (_techMode == techMode) return;
        _techMode = techMode;
        SetUserPolicies(enabled: !techMode);
    }

    private void SetUserPolicies(bool enabled)
    {
        if (_userSid is null) return;
        try
        {
            using var key = Registry.Users.CreateSubKey(_userSid + "\\" + PoliciesKey, writable: true);
            foreach (var name in UserPolicies)
            {
                if (enabled) key.SetValue(name, 1, RegistryValueKind.DWord);
                else key.DeleteValue(name, throwOnMissingValue: false);
            }
        }
        catch (Exception e)
        {
            log.LogError("Siyosatlarni yozib bo'lmadi ({Sid}): {Message}", _userSid, e.Message);
        }
    }

    /// <summary>O'chirishda (uninstall): yuklangan barcha foydalanuvchi profillaridan siyosat va ish stoli almashtirishni olib tashlash.</summary>
    public static void RemoveAllUserPolicies()
    {
        foreach (var sid in Registry.Users.GetSubKeyNames()) RemoveForSid(sid);
    }

    private static void RemoveForSid(string sid)
    {
        try
        {
            using (var key = Registry.Users.OpenSubKey(sid + "\\" + PoliciesKey, writable: true))
            {
                if (key is not null)
                {
                    foreach (var name in UserPolicies) key.DeleteValue(name, throwOnMissingValue: false);
                }
            }
            using var winlogon = Registry.Users.OpenSubKey(sid + "\\" + WinlogonKey, writable: true);
            if (winlogon?.GetValue("Shell") is string shell
                && shell.EndsWith("ClubPass.Shell.exe", StringComparison.OrdinalIgnoreCase))
            {
                winlogon.DeleteValue("Shell", throwOnMissingValue: false);
            }
        }
        catch (UnauthorizedAccessException)
        {
            // tizim profillari
        }
        catch (System.Security.SecurityException)
        {
        }
    }

    /// <summary>Sessiya tugadi: foydalanuvchi sessiyasidagi ruxsat etilmagan jarayonlar yopiladi.</summary>
    public void KillUserProcesses(int userSessionId, IEnumerable<string>? allowList)
    {
        if (userSessionId <= 0) return;
        var killed = new List<string>();
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                try
                {
                    if (!ProcessPolicy.ShouldKill(p.ProcessName, p.SessionId, userSessionId, allowList)) continue;
                    p.Kill(entireProcessTree: true);
                    killed.Add(p.ProcessName);
                }
                catch (Exception)
                {
                    // allaqachon yopilgan yoki ruxsat yo'q
                }
            }
        }
        if (killed.Count > 0) log.LogInformation("Sessiyadan keyin yopildi: {Names}", string.Join(", ", killed.Distinct()));
    }

    /// <summary>Taqiqlangan dasturlarni yopadi (foydalanuvchi sessiyasida)</summary>
    public void KillBlocked(int userSessionId, IReadOnlySet<string> blocked)
    {
        if (blocked.Count == 0 || userSessionId <= 0) return;
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                try
                {
                    if (!AppPolicy.IsBlocked(p.ProcessName, p.SessionId, userSessionId, blocked)) continue;
                    p.Kill(entireProcessTree: true);
                    log.LogWarning("Taqiqlangan dastur yopildi: {Name}", p.ProcessName);
                }
                catch (Exception)
                {
                    // allaqachon yopilgan yoki ruxsat yo'q
                }
            }
        }
    }

    /// <summary>Admin buyrug'i: shu nomli jarayonlarni yopadi (faqat foydalanuvchi sessiyasida, ClubPass emas)</summary>
    public void KillByName(int userSessionId, string normalizedName)
    {
        if (userSessionId <= 0 || normalizedName.StartsWith("clubpass", StringComparison.Ordinal)) return;
        var target = new HashSet<string>(StringComparer.Ordinal) { normalizedName };
        var killed = 0;
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                try
                {
                    if (!AppPolicy.IsBlocked(p.ProcessName, p.SessionId, userSessionId, target)) continue;
                    p.Kill(entireProcessTree: true);
                    killed++;
                }
                catch (Exception)
                {
                    // allaqachon yopilgan yoki ruxsat yo'q
                }
            }
        }
        log.LogWarning("Admin buyrug'i: {Name} yopildi ({Count})", normalizedName, killed);
    }

    /// <summary>Foydalanuvchi sessiyasidagi dasturlar (tizim/ClubPass jarayonlarisiz)</summary>
    public static IReadOnlyList<string> UserApps(int userSessionId, IEnumerable<string>? allowList)
    {
        var list = new List<(string, int)>();
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                try
                {
                    list.Add((p.ProcessName, p.SessionId));
                }
                catch (Exception)
                {
                    // jarayon yopildi
                }
            }
        }
        return AppPolicy.UserApps(list, userSessionId, allowList);
    }

    public void Reboot()
    {
        log.LogWarning("Admin buyrug'i: qayta yuklash");
        using var p = Process.Start(new ProcessStartInfo("shutdown.exe", "/r /f /t 5 /c \"ClubPass: qayta yuklash\"")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
        });
    }

    public void Shutdown()
    {
        log.LogWarning("Admin buyrug'i: o'chirish");
        using var p = Process.Start(new ProcessStartInfo("shutdown.exe", "/s /f /t 5 /c \"ClubPass: o'chirish\"")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
        });
    }
}
