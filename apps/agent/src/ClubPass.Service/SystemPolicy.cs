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

    private static readonly string[] UserPolicies = ["DisableTaskMgr", "DisableLockWorkstation", "DisableChangePassword"];

    private string? _userSid;
    private bool _techMode;

    /// <summary>Shell ochilganda: shu foydalanuvchi uchun siyosatlarni yoqish.</summary>
    public void ApplyForUser(string? sid)
    {
        _userSid = sid;
        SetUserPolicies(enabled: !_techMode);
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

    /// <summary>O'chirishda (uninstall): yuklangan barcha foydalanuvchi profillaridan siyosatlarni olib tashlash.</summary>
    public static void RemoveAllUserPolicies()
    {
        foreach (var sid in Registry.Users.GetSubKeyNames())
        {
            try
            {
                using var key = Registry.Users.OpenSubKey(sid + "\\" + PoliciesKey, writable: true);
                if (key is null) continue;
                foreach (var name in UserPolicies) key.DeleteValue(name, throwOnMissingValue: false);
            }
            catch (UnauthorizedAccessException)
            {
                // tizim profillari
            }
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

    public void Reboot()
    {
        log.LogWarning("Admin buyrug'i: qayta yuklash");
        using var p = Process.Start(new ProcessStartInfo("shutdown.exe", "/r /f /t 5 /c \"ClubPass: qayta yuklash\"")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
        });
    }
}
