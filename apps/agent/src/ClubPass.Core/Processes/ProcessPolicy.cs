namespace ClubPass.Core.Processes;

/// <summary>
/// Sessiya tugaganda foydalanuvchi sessiyasidagi qaysi jarayonlar yopilishini aniqlaydi.
/// Ruxsat etilgan ro'yxatdagilar (Windows qobig'i, ClubPass) qoladi, qolgani (o'yinlar, brauzer,
/// launcherlar) yopiladi — keyingi mijoz oldingisining akkauntiga kira olmasligi uchun.
/// </summary>
public static class ProcessPolicy
{
    public static readonly IReadOnlyList<string> DefaultAllowList =
    [
        // ClubPass
        "ClubPass.Shell", "ClubPass.Service",
        // Windows qobig'i va tizim jarayonlari (foydalanuvchi sessiyasida ishlaydiganlari)
        "explorer", "sihost", "ctfmon", "dwm", "winlogon", "csrss", "fontdrvhost", "taskhostw",
        "RuntimeBroker", "ShellExperienceHost", "StartMenuExperienceHost", "SearchHost", "SearchApp",
        "TextInputHost", "dllhost", "conhost", "svchost", "smartscreen", "SecurityHealthSystray",
        "ApplicationFrameHost", "LockApp", "UserOOBEBroker", "Widgets", "WidgetService",
        "audiodg", "SystemSettings", "SystemSettingsBroker", "backgroundTaskHost", "CompPkgSrv",
        "ShellHost", "CrossDeviceResume", "WmiPrvSE", "MoUsoCoreWorker", "TabTip", "igfxEM",
        "RtkAudUService64", "NVDisplay.Container", "nvcontainer", "amdow", "AMDRSServ", "RadeonSoftware",
    ];

    /// <summary>true — jarayonni yopish kerak</summary>
    public static bool ShouldKill(
        string processName,
        int processSessionId,
        int userSessionId,
        IEnumerable<string>? allowList = null)
    {
        if (processSessionId != userSessionId || userSessionId <= 0) return false;
        var name = processName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
            ? processName[..^4]
            : processName;
        return !(allowList ?? DefaultAllowList).Any(a => string.Equals(a, name, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>
    /// Yo'l bilan: ruxsat ro'yxatidagi nom ham soxta bo'lishi mumkin (profildagi `svchost.exe` keylogger,
    /// o'zini `ClubPass.Shell.exe` deb atagan dastur). `clubpass*` faqat o'rnatish papkasidan, tizim
    /// nomlari esa foydalanuvchi profilidan tashqarida ishonchli. Yo'l o'qilmasa (himoyalangan tizim
    /// jarayoni) — nom bo'yicha qaror qoladi. Klub o'zi qo'shgan nomlarga yo'l cheklovi qo'yilmaydi.
    /// </summary>
    public static bool ShouldKill(
        string processName,
        string? path,
        int processSessionId,
        int userSessionId,
        string? installDir,
        string? userProfileDir,
        IEnumerable<string>? allowList = null)
    {
        if (ShouldKill(processName, processSessionId, userSessionId, allowList)) return true;
        if (processSessionId != userSessionId || userSessionId <= 0 || path is null) return false;
        var name = AppPolicy.Normalize(processName);
        if (name.StartsWith("clubpass", StringComparison.Ordinal))
            return installDir is not null && !ProcessGuard.IsUnder(path, installDir);
        var systemName = DefaultAllowList.Any(a => string.Equals(a, name, StringComparison.OrdinalIgnoreCase));
        return systemName && userProfileDir is not null && ProcessGuard.IsUnder(path, userProfileDir);
    }

    /// <summary>Jarayon haqiqatan o'rnatilgan Shell'mi (nom emas, to'liq yo'l bo'yicha)</summary>
    public static bool IsGenuineShell(string? imagePath, string shellPath)
    {
        var actual = ProcessGuard.NormalizePath(imagePath);
        return actual is not null && actual == ProcessGuard.NormalizePath(shellPath);
    }
}
