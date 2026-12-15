using System.Runtime.InteropServices;

namespace ClubPass.Shell;

/// <summary>
/// Windows vazifalar paneli (Pusk) mijozga ko'rinmasin. Odatda Shell explorer o'rnida turadi va
/// panel yo'q; lekin explorer ishlab qolsa (Shell almashtirilmagan o'rnatish, o'yin/dastur uni
/// ochgan) panel launcher ustida chiqadi. Shuning uchun asosiy va qo'shimcha monitorlardagi
/// panel oynalari yashiriladi va har soniyada tekshiriladi (explorer qayta ishga tushsa yana chiqadi).
/// Texnik rejimda va Shell yopilganda qaytariladi.
/// </summary>
internal static partial class Taskbar
{
    private const int SwHide = 0;
    private const int SwShow = 5;
    private static bool _hidden;

    /// <summary>true — yashirilgan holatda ushlab turiladi, false — qaytariladi</summary>
    public static void SetHidden(bool hidden)
    {
        if (_hidden == hidden) return;
        _hidden = hidden;
        Apply(hidden ? SwHide : SwShow, onlyIfVisible: false);
    }

    /// <summary>Taymerdan: yashirilishi kerak bo'lsa va panel qayta ko'ringan bo'lsa — yana yashiradi</summary>
    public static void Enforce()
    {
        if (_hidden) Apply(SwHide, onlyIfVisible: true);
    }

    private static void Apply(int cmd, bool onlyIfVisible)
    {
        try
        {
            foreach (var hwnd in TrayWindows())
            {
                if (onlyIfVisible && !IsWindowVisible(hwnd)) continue;
                ShowWindow(hwnd, cmd);
            }
        }
        catch
        {
            // explorer yo'q yoki API mavjud emas — e'tiborsiz
        }
    }

    private static IEnumerable<IntPtr> TrayWindows()
    {
        var main = FindWindowW("Shell_TrayWnd", null);
        if (main != IntPtr.Zero) yield return main;
        var prev = IntPtr.Zero;
        // Har bir qo'shimcha monitorning o'z paneli bor
        for (var i = 0; i < 16; i++)
        {
            prev = FindWindowExW(IntPtr.Zero, prev, "Shell_SecondaryTrayWnd", null);
            if (prev == IntPtr.Zero) yield break;
            yield return prev;
        }
    }

    [LibraryImport("user32.dll", StringMarshalling = StringMarshalling.Utf16)]
    private static partial IntPtr FindWindowW(string? className, string? windowName);

    [LibraryImport("user32.dll", StringMarshalling = StringMarshalling.Utf16)]
    private static partial IntPtr FindWindowExW(IntPtr parent, IntPtr childAfter, string? className, string? windowName);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool ShowWindow(IntPtr hwnd, int cmd);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool IsWindowVisible(IntPtr hwnd);
}
