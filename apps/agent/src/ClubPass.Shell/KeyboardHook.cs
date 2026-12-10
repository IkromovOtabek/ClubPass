using System.Diagnostics;
using System.Runtime.InteropServices;

namespace ClubPass.Shell;

/// <summary>
/// Past darajadagi klaviatura hook'i (WH_KEYBOARD_LL): qulf holatida Win, Alt+Tab, Alt+Esc,
/// Ctrl+Esc, Alt+F4, Ctrl+Shift+Esc bloklanadi. Ctrl+Alt+Del'ni dastur bloklay olmaydi —
/// uning menyusidagi xavfli bandlar xizmat tomonidan siyosat orqali o'chiriladi.
/// Qulf holatida Win+P — texnik rejim PIN oynasini ochadi (Windows'ning proyeksiya menyusi
/// chiqmaydi: Win baribir bloklangan). PIN to'g'ri bo'lmaguncha ish stoliga o'tilmaydi.
/// </summary>
internal sealed partial class KeyboardHook : IDisposable
{
    private const int WhKeyboardLl = 13;
    private const int VkTab = 0x09, VkEscape = 0x1B, VkF4 = 0x73, VkLWin = 0x5B, VkRWin = 0x5C;
    private const int VkControl = 0x11, VkShift = 0x10, VkApps = 0x5D, VkP = 0x50;
    private const uint LlkhfAltDown = 0x20;
    private const int WmKeyDown = 0x0100, WmSysKeyDown = 0x0104, WmKeyUp = 0x0101, WmSysKeyUp = 0x0105;

    private readonly LowLevelKeyboardProc _proc; // GC yig'ib olmasligi uchun maydonda
    private readonly Func<bool> _shouldBlock;
    private readonly Action? _onUnlockHotkey;
    private readonly Func<bool>? _hotkeyActive;
    private bool _winDown;
    private IntPtr _hook;

    /// <param name="onUnlockHotkey">Win+P bosilganda (texnik rejim PIN oynasi); UI oqimida chaqiriladi</param>
    /// <param name="hotkeyActive">Win+P qabul qilinadimi (qulf va sessiyada ha, texnik rejimda yo'q). null — faqat shouldBlock holatida</param>
    public KeyboardHook(Func<bool> shouldBlock, Action? onUnlockHotkey = null, Func<bool>? hotkeyActive = null)
    {
        _shouldBlock = shouldBlock;
        _onUnlockHotkey = onUnlockHotkey;
        _hotkeyActive = hotkeyActive;
        _proc = HookCallback;
        using var module = Process.GetCurrentProcess().MainModule!;
        _hook = SetWindowsHookEx(WhKeyboardLl, _proc, GetModuleHandle(module.ModuleName), 0);
        if (_hook == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
    }

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct KbdLlHookStruct
    {
        public int VkCode;
        public int ScanCode;
        public uint Flags;
        public uint Time;
        public IntPtr ExtraInfo;
    }

    private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var k = Marshal.PtrToStructure<KbdLlHookStruct>(lParam);
            var msg = (long)wParam;
            var down = msg is WmKeyDown or WmSysKeyDown;
            var up = msg is WmKeyUp or WmSysKeyUp;

            // Win tugma holatini o'zimiz kuzatamiz (hook bloklaganda GetAsyncKeyState ishonchsiz)
            if (k.VkCode is VkLWin or VkRWin)
            {
                if (down) _winDown = true;
                else if (up) _winDown = false;
            }

            // Win+P — texnik rejim PIN oynasini ochadi (qulf ham, sessiya ham; P yutiladi,
            // Win ham bloklanadi, Windows proyeksiya menyusi chiqmaydi). Texnik rejimda o'chiq.
            var hotkeyOn = _hotkeyActive?.Invoke() ?? _shouldBlock();
            if (down && k.VkCode == VkP && _winDown && hotkeyOn)
            {
                _onUnlockHotkey?.Invoke();
                return 1;
            }
            // Sessiya holatida Win+P ishlashi uchun Win tugmasining o'zini ham yutamiz
            // (aks holda Windows proyeksiya oynasini ochib yuboradi)
            if (hotkeyOn && k.VkCode is VkLWin or VkRWin)
            {
                return 1;
            }

            if (_shouldBlock())
            {
                var alt = (k.Flags & LlkhfAltDown) != 0;
                var ctrl = (GetAsyncKeyState(VkControl) & 0x8000) != 0;
                var shift = (GetAsyncKeyState(VkShift) & 0x8000) != 0;
                var block =
                    k.VkCode is VkLWin or VkRWin or VkApps ||
                    (alt && k.VkCode is VkTab or VkEscape or VkF4) ||
                    (ctrl && k.VkCode == VkEscape) ||
                    (ctrl && shift && k.VkCode == VkEscape);
                if (block) return 1;
            }
        }
        return CallNextHookEx(_hook, nCode, wParam, lParam);
    }

    public void Dispose()
    {
        if (_hook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_hook);
            _hook = IntPtr.Zero;
        }
    }

    [LibraryImport("user32.dll", EntryPoint = "SetWindowsHookExW", SetLastError = true)]
    private static partial IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

    [LibraryImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool UnhookWindowsHookEx(IntPtr hhk);

    [LibraryImport("user32.dll")]
    private static partial IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [LibraryImport("user32.dll")]
    private static partial short GetAsyncKeyState(int vKey);

    [LibraryImport("kernel32.dll", EntryPoint = "GetModuleHandleW", StringMarshalling = StringMarshalling.Utf16)]
    private static partial IntPtr GetModuleHandle(string lpModuleName);
}
