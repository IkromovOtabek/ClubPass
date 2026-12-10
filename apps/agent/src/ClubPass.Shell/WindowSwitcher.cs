using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace ClubPass.Shell;

/// <summary>
/// Sessiya pastki panelidagi "ochilgan oynalar" ro'yxati: Alt+Tab'ga tushadigan ko'rinadigan
/// top-level oynalarni sanaydi (Shell'ning o'z oynalari, explorer va tool-window'lar chiqariladi),
/// har biriga nom va (iloji bo'lsa) ikonka beradi, bosilganda oldinga chiqaradi.
/// </summary>
internal static class WindowSwitcher
{
    internal sealed record OpenWindow(IntPtr Handle, string Title, ImageSource? Icon);

    public static List<OpenWindow> List()
    {
        var self = (uint)Environment.ProcessId;
        var result = new List<OpenWindow>();
        var seen = new HashSet<IntPtr>();

        EnumWindows((hwnd, _) =>
        {
            if (!IsWindowVisible(hwnd)) return true;

            var ex = (long)GetWindowLongPtr(hwnd, GwlExStyle);
            if ((ex & WsExToolWindow) != 0) return true; // vositaviy oynalar — ro'yxatda emas

            // Egalik qilinган oynalar (dialoglar) — faqat APPWINDOW bo'lsa
            if (GetWindow(hwnd, GwOwner) != IntPtr.Zero && (ex & WsExAppWindow) == 0) return true;

            // DWM yashirgan (cloaked) UWP "arvoh" oynalari
            if (DwmGetWindowAttribute(hwnd, DwmwaCloaked, out var cloaked, sizeof(int)) == 0 && cloaked != 0) return true;

            var buf = new char[512];
            var n = GetWindowText(hwnd, buf, buf.Length);
            if (n == 0) return true;
            var title = new string(buf, 0, n).Trim();
            if (title.Length == 0) return true;

            if (GetWindowThreadProcessId(hwnd, out var pid) == 0) return true;
            if (pid == self) return true; // Shell'ning o'z oynalari

            if (IsExcludedProcess(pid)) return true;

            if (seen.Add(hwnd)) result.Add(new OpenWindow(hwnd, title, TryGetIcon(hwnd)));
            return true;
        }, IntPtr.Zero);

        return result;
    }

    /// <summary>Oynani oldinga chiqaradi (yig'ilgan bo'lsa — tiklaydi)</summary>
    public static void Activate(IntPtr hwnd)
    {
        if (IsIconic(hwnd)) ShowWindow(hwnd, SwRestore);
        SetForegroundWindow(hwnd);
    }

    private static bool IsExcludedProcess(uint pid)
    {
        try
        {
            using var p = Process.GetProcessById((int)pid);
            var name = p.ProcessName;
            // Windows qobig'i va bizning xizmat ro'yxatda ko'rinmasin
            return name.Equals("explorer", StringComparison.OrdinalIgnoreCase)
                || name.Equals("ClubPass.Service", StringComparison.OrdinalIgnoreCase)
                || name.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static BitmapSource? TryGetIcon(IntPtr hwnd)
    {
        try
        {
            var h = SendMessage(hwnd, WmGetIcon, IconSmall2, IntPtr.Zero);
            if (h == IntPtr.Zero) h = SendMessage(hwnd, WmGetIcon, IconSmall, IntPtr.Zero);
            if (h == IntPtr.Zero) h = GetClassLongPtr(hwnd, GclpHIconSm);
            if (h == IntPtr.Zero) h = GetClassLongPtr(hwnd, GclpHIcon);
            if (h == IntPtr.Zero) return null;
            // HICON oyna/klassga tegishli — yo'q qilmaymiz; CreateBitmapSource nusxa oladi
            var img = Imaging.CreateBitmapSourceFromHIcon(h, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
            img.Freeze();
            return img;
        }
        catch (Exception)
        {
            return null;
        }
    }

    // ---- P/Invoke ----

    private const int GwlExStyle = -20;
    private const long WsExToolWindow = 0x00000080;
    private const long WsExAppWindow = 0x00040000;
    private const uint GwOwner = 4;
    private const int DwmwaCloaked = 14;
    private const int SwRestore = 9;
    private const uint WmGetIcon = 0x007F;
    private const int GclpHIcon = -14;
    private const int GclpHIconSm = -34;
    private static readonly IntPtr IconSmall = new(0);
    private static readonly IntPtr IconSmall2 = new(2);

    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hwnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hwnd);

    [DllImport("user32.dll", EntryPoint = "GetWindowTextW", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, [Out] char[] lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr hwnd, uint uCmd);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SendMessageW")]
    private static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")]
    private static extern IntPtr GetClassLongPtr(IntPtr hwnd, int nIndex);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
}
