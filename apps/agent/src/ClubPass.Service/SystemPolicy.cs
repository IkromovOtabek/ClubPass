using System.Diagnostics;
using ClubPass.Core.Processes;
using ClubPass.Core.Protocol;
using Microsoft.Win32;

namespace ClubPass.Service;

/// <summary>
/// Tizim darajasidagi himoya (Windows siyosatlari, foydalanuvchi registr bo'limida): Task Manager,
/// Ctrl+Alt+Del menyusi bandlari, Win+R, boshqaruv paneli, disklar, fleshka, cmd/regedit. Ctrl+Alt+Del'ni
/// dastur bloklay olmaydi (Windows qoidasi) — menyudagi xavfli bandlar o'chiriladi. Mijoz akkauntida
/// Windows ish stoli (explorer) o'rniga ClubPass Shell ochiladi. Qaysi siyosat yoqilishi klub
/// sozlamasidan (<see cref="PcSecurityPolicy"/>); texnik rejimda hammasi vaqtincha olinadi.
/// Administrator akkaunti klub `lockAdminAccounts` (va PIN) bilan cheklanadi, aks holda tegilmaydi.
/// </summary>
internal sealed class SystemPolicy(ILogger<SystemPolicy> log)
{
    private const string SystemKey = @"Software\Microsoft\Windows\CurrentVersion\Policies\System";
    private const string ExplorerKey = @"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer";
    private const string CmdKey = @"Software\Policies\Microsoft\Windows\System";
    private const string UsbKey = @"Software\Policies\Microsoft\Windows\RemovableStorageDevices";
    private const string WinlogonKey = @"Software\Microsoft\Windows NT\CurrentVersion\Winlogon";
    private const string ProfileListKey = @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\";

    /// <summary>Barcha disklar (A–Z) bitmaskasi</summary>
    private const int AllDrives = 0x03FFFFFF;

    private sealed record PolicyValue(string Key, string Name, int Value, Func<PcSecurityPolicy, bool> When);

    /// <summary>Foydalanuvchi (HKU\&lt;sid&gt;) siyosatlari — faqat shular boshqariladi, boshqa qiymatlarga tegilmaydi</summary>
    private static readonly PolicyValue[] UserValues =
    [
        new(SystemKey, "DisableTaskMgr", 1, _ => true),
        new(SystemKey, "DisableLockWorkstation", 1, _ => true),
        new(SystemKey, "DisableChangePassword", 1, _ => true),
        new(SystemKey, "DisableRegistryTools", 1, p => p.BlockSystemTools),
        // 2 — buyruq satri yopiq, lekin o'yinlarning .bat fayllari ishlaydi
        new(CmdKey, "DisableCMD", 2, p => p.BlockSystemTools),
        new(ExplorerKey, "NoRun", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoControlPanel", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoWinKeys", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoTrayContextMenu", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoViewContextMenu", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoFolderOptions", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoSetTaskbar", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoLogoff", 1, p => p.RestrictShell),
        new(ExplorerKey, "NoDrives", AllDrives, p => p.HideDrives),
        new(ExplorerKey, "NoViewOnDrive", AllDrives, p => p.HideDrives),
        new(UsbKey, "Deny_All", 1, p => p.BlockUsbStorage),
    ];

    /// <summary>Kompyuter (HKLM) siyosatlari: Ctrl+Alt+Del'dagi "Foydalanuvchini almashtirish"</summary>
    private static readonly PolicyValue[] MachineValues =
    [
        new(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System", "HideFastUserSwitching", 1, p => p.RestrictShell),
    ];

    private readonly object _gate = new();
    private string? _userSid;
    private bool _isAdmin;
    private string? _shellPath;
    private string? _profileDir;
    private bool _techMode;
    private bool _pinConfigured;
    private PcSecurityPolicy _policy = PcSecurityPolicy.Default;

    /// <summary>Joriy foydalanuvchi profili (C:\Users\...) — ishonchsiz papkalarni aniqlash uchun</summary>
    public string? UserProfileDir
    {
        get
        {
            lock (_gate) return _profileDir;
        }
    }

    /// <summary>
    /// Jarayonlar nazorati uchun amaldagi siyosat: texnik rejimda yoki cheklanmagan administrator
    /// akkauntida — <see cref="PcSecurityPolicy.Off"/> (faqat klub taqiqlagan dasturlar yopiladi).
    /// </summary>
    public PcSecurityPolicy GuardPolicy
    {
        get
        {
            lock (_gate) return _techMode || !Locked ? PcSecurityPolicy.Off : _policy;
        }
    }

    /// <summary>`agent.health.adminSession`: kirgan foydalanuvchi administrator va cheklanmagan (null — hech kim kirmagan)</summary>
    public bool? AdminSession
    {
        get
        {
            lock (_gate) return _userSid is null ? null : _isAdmin && !Locked;
        }
    }

    private int _startSession = -1;
    private DateTime? _sessionStartUtc;

    /// <summary>
    /// Explorer shu kirishning Windows qobig'imi (<see cref="ProcessGuard.IsExplorerLogonShell"/>):
    /// foydalanuvchining Winlogon `Shell` qiymati va u yozilgan vaqt sessiya boshlanishi bilan solishtiriladi.
    /// Faqat jarayonlar nazorati tsiklidan chaqiriladi.
    /// </summary>
    public bool ExplorerIsLogonShell(int sessionId)
    {
        string? sid;
        lock (_gate) sid = _userSid;
        if (sid is null || sessionId <= 0) return false;
        try
        {
            using var key = Registry.Users.OpenSubKey(sid + "\\" + WinlogonKey);
            var shell = key?.GetValue("Shell") as string;
            var clubPassShell = shell?.EndsWith("ClubPass.Shell.exe", StringComparison.OrdinalIgnoreCase) == true;
            var changed = key is null ? null : Native.KeyLastWriteUtc(key);
            return ProcessGuard.IsExplorerLogonShell(clubPassShell, changed, SessionStartUtc(sessionId));
        }
        catch (Exception e)
        {
            log.LogDebug("Qobiq holatini o'qib bo'lmadi: {Message}", e.Message);
            return false;
        }
    }

    /// <summary>Sessiya boshlangan vaqt — shu sessiyadagi winlogon.exe ishga tushgan payt</summary>
    private DateTime? SessionStartUtc(int sessionId)
    {
        if (_startSession == sessionId) return _sessionStartUtc;
        DateTime? earliest = null;
        foreach (var p in Process.GetProcessesByName("winlogon"))
        {
            using (p)
            {
                try
                {
                    if (p.SessionId != sessionId) continue;
                    var started = p.StartTime.ToUniversalTime();
                    if (earliest is null || started < earliest) earliest = started;
                }
                catch (Exception)
                {
                    // jarayon yopildi yoki ruxsat yo'q
                }
            }
        }
        if (earliest is null) return null; // keyingi safar qayta urinamiz
        _startSession = sessionId;
        _sessionStartUtc = earliest;
        return earliest;
    }

    /// <summary>Administrator ham klub sozlamasi va PIN bilan cheklanadi (PIN'siz — o'zini qulflab qo'ymasin)</summary>
    private bool Locked => !_isAdmin || (_policy.LockAdminAccounts && _pinConfigured);

    /// <summary>Shell ochilganda (har foydalanuvchi uchun) — siyosatlar va ish stoli almashtirish qo'llanadi.</summary>
    public void ApplyForUser(string? sid, bool isAdministrator, string shellPath)
    {
        if (sid is null) return;
        lock (_gate)
        {
            _userSid = sid;
            _isAdmin = isAdministrator;
            _shellPath = shellPath;
            _profileDir = ProfileDir(sid);
            Reapply();
        }
    }

    /// <summary>Texnik rejimda cheklovlar vaqtincha olinadi (ish stoli almashtirish qoladi).</summary>
    public void SetTechMode(bool techMode)
    {
        lock (_gate)
        {
            if (_techMode == techMode) return;
            _techMode = techMode;
            Reapply();
        }
    }

    /// <summary>Server yangi siyosat yubordi yoki PIN o'rnatildi/olindi.</summary>
    public void SetSecurity(PcSecurityPolicy policy, bool pinConfigured)
    {
        ArgumentNullException.ThrowIfNull(policy);
        lock (_gate)
        {
            if (_policy.Equivalent(policy) && _pinConfigured == pinConfigured) return;
            _policy = policy;
            _pinConfigured = pinConfigured;
            Reapply();
        }
    }

    private int _controlPanelGen;

    /// <summary>
    /// NVIDIA/AMD panelini ochish uchun NoControlPanel siyosati vaqtincha olinadi (dastur faqat ishga
    /// tushishda tekshiradi), <paramref name="duration"/>dan keyin qaytariladi. Control/Sozlamalar baribir
    /// ProcessGuard bilan yopiladi (BlockSystemTools/RestrictShell).
    /// </summary>
    public void AllowControlPanelBriefly(TimeSpan duration)
    {
        int gen;
        lock (_gate)
        {
            if (_userSid is not { } sid || !Locked || _techMode || !_policy.RestrictShell) return;
            gen = ++_controlPanelGen;
            try
            {
                using var key = Registry.Users.OpenSubKey(sid + "\\" + ExplorerKey, writable: true);
                key?.DeleteValue("NoControlPanel", throwOnMissingValue: false);
                log.LogInformation("Videokarta paneli: NoControlPanel {Seconds} s ga olindi", (int)duration.TotalSeconds);
            }
            catch (Exception e)
            {
                log.LogWarning("NoControlPanel olinmadi: {Message}", e.Message);
                return;
            }
        }
        _ = Task.Delay(duration).ContinueWith(_ =>
        {
            lock (_gate)
            {
                if (gen == _controlPanelGen) Reapply();
            }
        }, TaskScheduler.Default);
    }

    private void Reapply()
    {
        if (_userSid is not { } sid) return;
        var active = Locked && !_techMode ? _policy : null;
        try
        {
            WriteValues(Registry.Users, sid + "\\", UserValues, active);
            WriteValues(Registry.LocalMachine, "", MachineValues, active);
        }
        catch (Exception e)
        {
            log.LogError("Siyosatlarni yozib bo'lmadi ({Sid}): {Message}", sid, e.Message);
        }
        SetShell(sid, Locked ? _shellPath : null);
        log.LogInformation(
            "Xavfsizlik: {Sid} admin={Admin} cheklangan={Locked} texnik={Tech}", sid, _isAdmin, Locked, _techMode);
    }

    /// <summary>active=null — boshqariladigan barcha qiymatlar o'chiriladi</summary>
    private static void WriteValues(RegistryKey root, string prefix, PolicyValue[] values, PcSecurityPolicy? active)
    {
        foreach (var group in values.GroupBy(v => v.Key))
        {
            var enable = group.Where(v => active is not null && v.When(active)).ToList();
            if (enable.Count == 0)
            {
                using var existing = root.OpenSubKey(prefix + group.Key, writable: true);
                if (existing is null) continue;
                foreach (var v in group) existing.DeleteValue(v.Name, throwOnMissingValue: false);
                continue;
            }
            using var key = root.CreateSubKey(prefix + group.Key, writable: true);
            foreach (var v in group)
            {
                if (enable.Contains(v)) key.SetValue(v.Name, v.Value, RegistryValueKind.DWord);
                else key.DeleteValue(v.Name, throwOnMissingValue: false);
            }
        }
    }

    /// <summary>Keyingi kirishdan boshlab Windows qobig'i: ClubPass Shell (shellPath) yoki standart (null)</summary>
    private void SetShell(string sid, string? shellPath)
    {
        try
        {
            using var key = Registry.Users.CreateSubKey(sid + "\\" + WinlogonKey, writable: true);
            var current = key.GetValue("Shell") as string;
            if (shellPath is not null)
            {
                if (string.Equals(current, shellPath, StringComparison.OrdinalIgnoreCase)) return;
                key.SetValue("Shell", shellPath, RegistryValueKind.String);
                log.LogInformation("Akkaunt ({Sid}) uchun ish stoli ClubPass Shell'ga almashtirildi", sid);
            }
            else if (current?.EndsWith("ClubPass.Shell.exe", StringComparison.OrdinalIgnoreCase) == true)
            {
                key.DeleteValue("Shell", throwOnMissingValue: false);
                log.LogInformation("Akkaunt ({Sid}) uchun Windows ish stoli qaytarildi", sid);
            }
        }
        catch (Exception e)
        {
            log.LogError("Ish stolini almashtirib bo'lmadi ({Sid}): {Message}", sid, e.Message);
        }
    }

    private static string? ProfileDir(string sid)
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(ProfileListKey + sid);
            return key?.GetValue("ProfileImagePath") is string p ? Environment.ExpandEnvironmentVariables(p) : null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    /// <summary>O'chirishda ClubPass Shell o'rnatilgan profillarni, shu jumladan tizimdan chiqqanlarni tiklaydi.</summary>
    public static void RemoveAllUserPolicies()
    {
        using (var profiles = Registry.LocalMachine.OpenSubKey(ProfileListKey.TrimEnd('\\')))
        {
            foreach (var sid in profiles?.GetSubKeyNames() ?? [])
            {
                if (!sid.StartsWith("S-1-5-21-", StringComparison.Ordinal)
                    && !sid.StartsWith("S-1-12-1-", StringComparison.Ordinal)) continue;
                if (sid.EndsWith(".bak", StringComparison.OrdinalIgnoreCase)) continue;
                try
                {
                    RestoreProfile(sid);
                }
                catch (Exception e)
                {
                    Console.Error.WriteLine($"ClubPass: {sid} profili tekshirilmadi: {e.Message}");
                }
            }
        }
        try
        {
            WriteValues(Registry.LocalMachine, "", MachineValues, null);
        }
        catch (Exception)
        {
            // ruxsat yo'q
        }
    }

    private static void RestoreProfile(string sid)
    {
        using (var loaded = Registry.Users.OpenSubKey(sid))
        {
            if (loaded is not null)
            {
                RestoreMountedProfile(sid);
                return;
            }
        }

        var profile = ProfileDir(sid);
        if (profile is null || !Path.IsPathFullyQualified(profile)) return;
        var hive = Path.Combine(profile, "NTUSER.DAT");
        if (!File.Exists(hive)) return;
        var mount = "ClubPassCleanup_" + Guid.NewGuid().ToString("N");
        if (!RunRegistryCommand("load", @"HKU\" + mount, hive))
        {
            // Profil shu orada Windows tomonidan yuklangan bo'lishi mumkin.
            using var loaded = Registry.Users.OpenSubKey(sid);
            if (loaded is not null) RestoreMountedProfile(sid);
            else Console.Error.WriteLine($"ClubPass: {sid} profili yuklanmadi");
            return;
        }

        try
        {
            RestoreMountedProfile(mount);
        }
        finally
        {
            if (!RunRegistryCommand("unload", @"HKU\" + mount))
                Console.Error.WriteLine($"ClubPass: {sid} profilini registrdan ajratib bo'lmadi");
        }
    }

    private static void RestoreMountedProfile(string mount)
    {
        using var winlogon = Registry.Users.OpenSubKey(mount + "\\" + WinlogonKey, writable: true);
        if (winlogon?.GetValue("Shell") is not string shell
            || !string.Equals(Path.GetFileName(shell.Trim('"')), "ClubPass.Shell.exe", StringComparison.OrdinalIgnoreCase)) return;

        winlogon.DeleteValue("Shell", throwOnMissingValue: false);
        WriteValues(Registry.Users, mount + "\\", UserValues, null);
    }

    private static bool RunRegistryCommand(params string[] arguments)
    {
        var start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "reg.exe"))
        {
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        using var process = Process.Start(start);
        if (process is null) return false;
        process.WaitForExit();
        return process.ExitCode == 0;
    }

    /// <summary>Sessiya tugadi: foydalanuvchi sessiyasidagi ruxsat etilmagan jarayonlar yopiladi.</summary>
    public void KillUserProcesses(int userSessionId, IEnumerable<string>? allowList)
    {
        if (userSessionId <= 0) return;
        // Cheklanmagan administrator akkaunti — ClubPass unga tegmaydi (klub admini ochgan dasturlar, masofaviy
        // boshqaruv: Tailscale/AnyDesk va h.k. yopilib, kompyuter qo'ldan chiqib ketmasin)
        if (AdminSession == true)
        {
            log.LogInformation("Sessiyadan keyin tozalash o'tkazib yuborildi: administrator akkaunti (cheklanmagan)");
            return;
        }
        var killed = new List<string>();
        var allow = allowList?.ToList();
        var profile = UserProfileDir;
        // Nom emas, yo'l ham tekshiriladi: profildagi `svchost.exe` yoki soxta `ClubPass.Shell.exe` qolmasin
        foreach (var p in ProcessSnapshot.Take(userSessionId))
        {
            if (!ProcessPolicy.ShouldKill(p.Name, p.Path, p.SessionId, userSessionId, AppContext.BaseDirectory, profile, allow))
                continue;
            try
            {
                using var process = Process.GetProcessById(p.Pid);
                process.Kill(entireProcessTree: true);
                killed.Add(AppPolicy.Normalize(p.Name));
            }
            catch (Exception)
            {
                // allaqachon yopilgan yoki ruxsat yo'q
            }
        }
        if (killed.Count > 0) log.LogInformation("Sessiyadan keyin yopildi: {Names}", string.Join(", ", killed.Distinct()));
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
