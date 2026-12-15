using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace ClubPass.Shell;

/// <summary>
/// Mijoz ekranidagi «Ochiq dasturlar» qatori uchun (Windows vazifalar paneli o'rnida): foydalanuvchi
/// ochgan asosiy oynalar (o'yin, brauzer) — Win+D bilan yig'ilganlari ham. Bosilganda oyna tiklanadi.
/// </summary>
internal static class OpenWindows
{
    /// <param name="Hung">Oyna javob bermayapti (Windows "Не отвечает" deydi)</param>
    public sealed record Item(IntPtr Handle, string Title, ImageSource? Icon, bool Hung);

    private const int GwOwner = 4;
    private const int GwlExStyle = -20;
    private const long WsExToolWindow = 0x80;
    private const long WsExAppWindow = 0x40000;
    private const int DwmwaCloaked = 14;
    private const int SwRestore = 9;
    private const uint WmGetIcon = 0x7F;
    private const uint SmtoAbortIfHung = 0x2;
    private const int GclpHIconSm = -34;
    private const int GclpHIcon = -14;

    /// <summary>Windows'ning o'z qobiq oynalari — ro'yxatga kirmaydi</summary>
    private static readonly HashSet<string> ShellClasses = new(StringComparer.Ordinal)
    {
        "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow",
        // Qotgan dastur o'rnida Windows chizadigan soxta oyna ("… (Не отвечает)") — asl oyna baribir ro'yxatda
        "Ghost",
    };

    /// <summary>Hozir ochiq foydalanuvchi oynalari (ClubPass oynalarisiz), Z-tartibda</summary>
    public static List<Item> List()
    {
        var self = (uint)Environment.ProcessId;
        var items = new List<Item>();
        EnumWindows((h, _) =>
        {
            try
            {
                if (!IsCandidate(h, self)) return true;
                // Qotgan oyna: ikonkani so'ramaymiz (SendMessage kutadi), sinf ikonkasi yetarli
                var hung = IsHungAppWindow(h);
                items.Add(new Item(h, Title(h), Icon(h, hung), hung));
            }
            catch (Exception)
            {
                // oyna shu orada yopildi — o'tkazib yuboramiz
            }
            return true;
        }, IntPtr.Zero);
        return items;
    }

    /// <summary>Oynani tiklab (yig'ilgan bo'lsa) old planga chiqaradi</summary>
    public static void Restore(IntPtr h)
    {
        if (!IsWindow(h)) return;
        AllowSetForegroundWindow(-1); // ASFW_ANY
        if (IsIconic(h)) ShowWindowAsync(h, SwRestore);
        SetForegroundWindow(h);
    }

    private static bool IsCandidate(IntPtr h, uint self)
    {
        if (!IsWindowVisible(h) || GetWindow(h, GwOwner) != IntPtr.Zero) return false;
        _ = GetWindowThreadProcessId(h, out var pid);
        if (pid == self || pid == 0) return false;
        var ex = GetWindowLongPtr(h, GwlExStyle).ToInt64();
        if ((ex & WsExToolWindow) != 0 && (ex & WsExAppWindow) == 0) return false;
        if (GetWindowTextLength(h) == 0) return false;
        // Yashirin (cloaked) UWP oynalari ko'rinmaydi, lekin "visible" deyiladi
        if (DwmGetWindowAttribute(h, DwmwaCloaked, out var cloaked, sizeof(int)) == 0 && cloaked != 0) return false;
        var cls = new char[256];
        var n = GetClassName(h, cls, cls.Length);
        return !ShellClasses.Contains(new string(cls, 0, Math.Max(0, n)));
    }

    private static string Title(IntPtr h)
    {
        var buffer = new char[GetWindowTextLength(h) + 1];
        var n = GetWindowText(h, buffer, buffer.Length);
        return new string(buffer, 0, Math.Max(0, n));
    }

    private static BitmapSource? Icon(IntPtr h, bool hung)
    {
        // Osilib qolgan oyna Shell'ni to'xtatmasin — javobni 50 ms kutamiz
        IntPtr icon = IntPtr.Zero;
        foreach (var type in hung ? Array.Empty<int>() : new[] { 2, 0, 1 }) // ICON_SMALL2, ICON_SMALL, ICON_BIG
        {
            if (SendMessageTimeout(h, WmGetIcon, (IntPtr)type, IntPtr.Zero, SmtoAbortIfHung, 50, out icon) != IntPtr.Zero
                && icon != IntPtr.Zero)
                break;
            icon = IntPtr.Zero;
        }
        if (icon == IntPtr.Zero) icon = GetClassLongPtr(h, GclpHIconSm);
        if (icon == IntPtr.Zero) icon = GetClassLongPtr(h, GclpHIcon);
        if (icon == IntPtr.Zero) return null;
        try
        {
            var src = Imaging.CreateBitmapSourceFromHIcon(icon, Int32Rect.Empty, BitmapSizeOptions.FromWidthAndHeight(20, 20));
            src.Freeze();
            return src;
        }
        catch (Exception)
        {
            return null;
        }
    }

#pragma warning disable SYSLIB1054 // EnumWindows callback'i bilan klassik DllImport soddaroq
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr hWnd, int cmd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int index);

    [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")]
    private static extern IntPtr GetClassLongPtr(IntPtr hWnd, int index);

    [DllImport("user32.dll", EntryPoint = "GetWindowTextLengthW")]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", EntryPoint = "GetWindowTextW", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, [Out] char[] text, int maxCount);

    [DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, [Out] char[] className, int maxCount);

    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr SendMessageTimeout(
        IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeoutMs, out IntPtr result);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindowAsync(IntPtr hWnd, int cmd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AllowSetForegroundWindow(int processId);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsHungAppWindow(IntPtr hWnd);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out int value, int size);
#pragma warning restore SYSLIB1054
}
