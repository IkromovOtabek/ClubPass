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
}
