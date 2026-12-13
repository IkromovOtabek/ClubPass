using System.Runtime.InteropServices;
using ClubPass.Core.Protocol;
using ClubPass.Core.Screen;

namespace ClubPass.Shell;

/// <summary>
/// Admin panelidan kelgan sichqoncha/klaviatura hodisalarini `SendInput` bilan bajaradi.
/// Koordinatalar butun virtual ish stoliga nisbatan (gdigrab "desktop" ham shuni yozadi).
/// Cheklov: administrator huquqi bilan ochilgan oynalarga (UIPI) kiritish o'tmaydi.
/// </summary>
internal static partial class RemoteInput
{
    private const uint InputMouse = 0;
    private const uint InputKeyboard = 1;

    private const uint MouseMove = 0x0001;
    private const uint MouseLeftDown = 0x0002;
    private const uint MouseLeftUp = 0x0004;
    private const uint MouseRightDown = 0x0008;
    private const uint MouseRightUp = 0x0010;
    private const uint MouseMiddleDown = 0x0020;
    private const uint MouseMiddleUp = 0x0040;
    private const uint MouseWheel = 0x0800;
    private const uint MouseVirtualDesk = 0x4000;
    private const uint MouseAbsolute = 0x8000;

    private const uint KeyExtended = 0x0001;
    private const uint KeyUp = 0x0002;
    private const int WheelDelta = 120;

    public static void Apply(IReadOnlyList<ScreenInputEvent> events)
    {
        var inputs = new List<INPUT>(events.Count * 2);
        foreach (var e in events)
        {
            switch (e.T)
            {
                case "move" when e.X is { } x && e.Y is { } y:
                    inputs.Add(Mouse(x, y, MouseMove));
                    break;
                case "down" when e.X is { } x && e.Y is { } y:
                    inputs.Add(Mouse(x, y, MouseMove | ButtonFlag(e.B, down: true)));
                    break;
                case "up":
                    // Koordinatasiz qo'yib yuborish (panel fokusdan chiqdi) — joyida
                    inputs.Add(e.X is { } ux && e.Y is { } uy && (ux > 0 || uy > 0)
                        ? Mouse(ux, uy, MouseMove | ButtonFlag(e.B, down: false))
                        : Raw(ButtonFlag(e.B, down: false), 0));
                    break;
                case "wheel" when e.Dy is { } dy && dy != 0:
                    inputs.Add(Raw(MouseWheel, unchecked((uint)(-Math.Clamp(dy, -20, 20) * WheelDelta))));
                    break;
                case "key" when KeyMap.Find(e.Code) is { } k:
                    var flags = (k.Extended ? KeyExtended : 0) | (e.Down == true ? 0 : KeyUp);
                    inputs.Add(new INPUT
                    {
                        type = InputKeyboard,
                        u = new InputUnion { ki = new KEYBDINPUT { wVk = k.Vk, dwFlags = flags } },
                    });
                    break;
            }
        }
        if (inputs.Count == 0) return;
        var arr = inputs.ToArray();
        _ = SendInput((uint)arr.Length, arr, Marshal.SizeOf<INPUT>());
    }

    private static uint ButtonFlag(int? b, bool down) => b switch
    {
        2 => down ? MouseRightDown : MouseRightUp,
        1 => down ? MouseMiddleDown : MouseMiddleUp,
        _ => down ? MouseLeftDown : MouseLeftUp,
    };

    /// <summary>0..1 → 0..65535 (MOUSEEVENTF_ABSOLUTE | VIRTUALDESK: barcha monitorlar)</summary>
    private static INPUT Mouse(double x, double y, uint flags) => new()
    {
        type = InputMouse,
        u = new InputUnion
        {
            mi = new MOUSEINPUT
            {
                dx = (int)Math.Round(Math.Clamp(x, 0, 1) * 65535),
                dy = (int)Math.Round(Math.Clamp(y, 0, 1) * 65535),
                dwFlags = flags | MouseAbsolute | MouseVirtualDesk,
            },
        },
    };

    private static INPUT Raw(uint flags, uint data) => new()
    {
        type = InputMouse,
        u = new InputUnion { mi = new MOUSEINPUT { dwFlags = flags, mouseData = data } },
    };

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public InputUnion u;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public nint dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public nint dwExtraInfo;
    }

    [LibraryImport("user32.dll", SetLastError = true)]
    private static partial uint SendInput(uint nInputs, [In] INPUT[] pInputs, int cbSize);
}
