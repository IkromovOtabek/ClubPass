using System.Runtime.InteropServices;
using ClubPass.Core.Screen;

namespace ClubPass.Shell;

/// <summary>
/// To'laekran o'yin ustida ClubPass'ning "har doim ustda" paneli sichqonchani ushlamasin:
/// o'yin old planda bo'lsa panel bosishni o'tkazib yuboradi (WS_EX_TRANSPARENT) va fokus olmaydi
/// (WS_EX_NOACTIVATE). Aks holda exclusive fullscreen'da ko'rinmay turgan panel bir yoki ikki
/// bosishda fokusni tortib, o'yinni yig'ib yuborardi va sudralib boshqa joyga ko'chardi.
/// </summary>
internal static partial class GameOverlay
{
    private const int GwlExStyle = -20;
    private const nint WsExTransparent = 0x20;
    private const nint WsExNoActivate = 0x08000000;
    private const uint MonitorDefaultToNearest = 2;
    private const int QunsRunningD3dFullScreen = 3;

    /// <summary>Old planda boshqa jarayonning to'laekran oynasi (o'yin) bormi</summary>
    public static bool ForegroundIsFullscreenGame()
    {
        try
        {
            var fg = GetForegroundWindow();
            if (fg == IntPtr.Zero) return false;
            GetWindowThreadProcessId(fg, out var pid);
            var foreign = pid != 0 && pid != (uint)Environment.ProcessId;
            if (!foreign) return false;
            if (!GetWindowRect(fg, out var r)) return false;
            var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
            var mon = MonitorFromWindow(fg, MonitorDefaultToNearest);
            if (mon == IntPtr.Zero || !GetMonitorInfo(mon, ref info)) return false;
            var d3d = SHQueryUserNotificationState(out var state) == 0 && state == QunsRunningD3dFullScreen;
            return GameFocus.IsFullscreenGame(
                foreign,
                ClassName(fg),
                new GameFocus.Bounds(r.Left, r.Top, r.Right, r.Bottom),
                new GameFocus.Bounds(info.Monitor.Left, info.Monitor.Top, info.Monitor.Right, info.Monitor.Bottom),
                d3d);
        }
        catch (Exception)
        {
            return false;
        }
    }

    /// <summary>Oyna bosishni o'tkazib yuborsin va fokus olmasin (true) yoki odatdagidek bo'lsin (false)</summary>
    public static void SetClickThrough(IntPtr hwnd, bool on)
    {
        if (hwnd == IntPtr.Zero) return;
        var style = GetWindowLongPtr(hwnd, GwlExStyle);
        var next = on ? style | WsExTransparent | WsExNoActivate : style & ~(WsExTransparent | WsExNoActivate);
        if (next != style) SetWindowLongPtr(hwnd, GwlExStyle, next);
    }

    private static string? ClassName(IntPtr h)
    {
        Span<char> buffer = stackalloc char[256];
        var n = GetClassName(h, ref MemoryMarshal.GetReference(buffer), buffer.Length);
        return n > 0 ? new string(buffer[..n]) : null;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect
    {
        public int Left, Top, Right, Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo
    {
        public int Size;
        public NativeRect Monitor;
        public NativeRect Work;
        public uint Flags;
    }

    [LibraryImport("user32.dll")]
    private static partial IntPtr GetForegroundWindow();

    [LibraryImport("user32.dll")]
    private static partial uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GetWindowRect(IntPtr hWnd, out NativeRect rect);

    [LibraryImport("user32.dll")]
    private static partial IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);

    [LibraryImport("user32.dll", EntryPoint = "GetMonitorInfoW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);

    [LibraryImport("user32.dll", EntryPoint = "GetClassNameW", StringMarshalling = StringMarshalling.Utf16)]
    private static partial int GetClassName(IntPtr hWnd, ref char name, int maxCount);

    [LibraryImport("shell32.dll")]
    private static partial int SHQueryUserNotificationState(out int state);

    [LibraryImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static partial nint GetWindowLongPtr(IntPtr hWnd, int index);

    [LibraryImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    private static partial nint SetWindowLongPtr(IntPtr hWnd, int index, nint value);
}
