namespace ClubPass.Core.Screen;

/// <summary>
/// Old planda to'laekran o'yin bormi — shunda ClubPass'ning "har doim ustda" paneli bosishni
/// ushlamasligi kerak. Exclusive fullscreen'da (CS 1.6, eski DirectX o'yinlar) DWM panelni
/// chizmaydi, lekin oyna sichqoncha bosishini baribir oladi: ko'rinmas panel bosilsa u fokusni
/// tortadi, o'yin fokussiz qolib o'zini yig'adi, panel esa sudralib boshqa joyga ko'chadi.
/// </summary>
public static class GameFocus
{
    public readonly record struct Bounds(int Left, int Top, int Right, int Bottom);

    /// <summary>Windows o'zining ish stoli/panel oynalari — o'yin emas</summary>
    private static readonly HashSet<string> ShellClasses = new(StringComparer.Ordinal)
    {
        "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
    };

    /// <param name="foreignProcess">Old plandagi oyna boshqa jarayonniki (ClubPass emas)</param>
    /// <param name="className">Old plandagi oyna sinfi</param>
    /// <param name="window">Oyna chegarasi</param>
    /// <param name="monitor">Oyna turgan monitor chegarasi</param>
    /// <param name="d3dFullscreen">Windows "D3D to'laekran ishlayapti" deydi (QUNS_RUNNING_D3D_FULL_SCREEN)</param>
    public static bool IsFullscreenGame(bool foreignProcess, string? className, Bounds window, Bounds monitor, bool d3dFullscreen)
    {
        if (!foreignProcess) return false;
        if (className is not null && ShellClasses.Contains(className)) return false;
        if (d3dFullscreen) return true;
        // Oyna monitorni to'liq qoplaydi (borderless yoki exclusive) — monitor bo'sh bo'lmasin
        return monitor.Right > monitor.Left && monitor.Bottom > monitor.Top
            && window.Left <= monitor.Left && window.Top <= monitor.Top
            && window.Right >= monitor.Right && window.Bottom >= monitor.Bottom;
    }
}
