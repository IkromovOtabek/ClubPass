using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace ClubPass.Shell;

/// <summary>
/// Past darajadagi klaviatura hook'i (WH_KEYBOARD_LL): qulf holatida Win, Alt+Tab, Alt+Esc,
/// Ctrl+Esc, Alt+F4, Ctrl+Shift+Esc bloklanadi. Ctrl+Alt+Del'ni dastur bloklay olmaydi —
/// uning menyusidagi xavfli bandlar xizmat tomonidan siyosat orqali o'chiriladi.
/// Win+P — texnik rejim PIN oynasini ochadi (Windows proyeksiya menyusi chiqmaydi: Win
/// baribir bloklangan). PIN to'g'ri bo'lmaguncha ish stoliga o'tilmaydi.
///
/// Hook UI oqimida emas, ALOHIDA oqimda (o'z xabar tsikli bilan) ishlaydi: aks holda UI
/// oqimi band bo'lganda (masalan explorer ishga tushirishda) Windows hook'ni "sekin" deb
/// jimgina o'chiradi (LowLevelHooksTimeout) va keyin Win+P ishlamay qoladi.
/// </summary>
internal sealed partial class KeyboardHook : IDisposable
{
    private const int WhKeyboardLl = 13;
    private const int VkTab = 0x09, VkEscape = 0x1B, VkF4 = 0x73, VkF12 = 0x7B, VkLWin = 0x5B, VkRWin = 0x5C;
    private const int VkControl = 0x11, VkShift = 0x10, VkApps = 0x5D, VkP = 0x50, VkD = 0x44;
    private const uint LlkhfAltDown = 0x20;
    private const int WmKeyDown = 0x0100, WmSysKeyDown = 0x0104, WmKeyUp = 0x0101, WmSysKeyUp = 0x0105;
    private const uint WmQuit = 0x0012;

    private readonly LowLevelKeyboardProc _proc; // GC yig'ib olmasligi uchun maydonda
    private readonly Func<bool> _shouldBlock;
    private readonly Action? _onUnlockHotkey;
    private readonly Func<bool>? _hotkeyActive;
    private readonly Action? _onShowDesktop;
    private readonly Func<bool>? _exitHotkeyActive;
    private readonly ManualResetEventSlim _ready = new(false);
    private readonly Thread _thread;
    private volatile bool _winDown;
    private uint _threadId;
    private IntPtr _hook;

    /// <param name="onUnlockHotkey">Win+P bosilganda (texnik rejim PIN oynasi); UI oqimiga o'tkaziladi</param>
    /// <param name="hotkeyActive">Win+P qabul qilinadimi (qulf va sessiyada ha, texnik rejimda yo'q). null — faqat shouldBlock holatida</param>
    /// <param name="onShowDesktop">Win+D (sessiyada): o'yinni yig'ib, mijoz ekraniga qaytish; UI oqimiga o'tkaziladi</param>
    /// <param name="exitHotkeyActive">Texnik rejimda Ctrl+Shift+P (Win'siz) ham <paramref name="onUnlockHotkey"/>ni chaqiradimi — mijoz ekraniga qaytish uchun</param>
    public KeyboardHook(Func<bool> shouldBlock, Action? onUnlockHotkey = null, Func<bool>? hotkeyActive = null,
        Action? onShowDesktop = null, Func<bool>? exitHotkeyActive = null)
    {
        _onShowDesktop = onShowDesktop;
        _exitHotkeyActive = exitHotkeyActive;
        _shouldBlock = shouldBlock;
        _onUnlockHotkey = onUnlockHotkey;
        _hotkeyActive = hotkeyActive;
        _proc = HookCallback;
        _thread = new Thread(ThreadMain) { IsBackground = true, Name = "ClubPassKbdHook" };
        _thread.Start();
        _ready.Wait(5000);
        if (_hook == IntPtr.Zero) throw new Win32Exception();
    }

    private void ThreadMain()
    {
        using (var module = Process.GetCurrentProcess().MainModule!)
        {
            _hook = SetWindowsHookEx(WhKeyboardLl, _proc, GetModuleHandle(module.ModuleName), 0);
        }
        _threadId = GetCurrentThreadId();
        _ready.Set();
        if (_hook == IntPtr.Zero) return;

        // WH_KEYBOARD_LL hook'i shu oqimda xabar tsikli bo'lishini talab qiladi
        while (GetMessageW(out var m, IntPtr.Zero, 0, 0) > 0)
        {
            TranslateMessage(in m);
            DispatchMessageW(in m);
        }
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

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeMessage
    {
        public IntPtr Hwnd;
        public uint Message;
        public IntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public int PtX;
        public int PtY;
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

            // Texnik rejim PIN oynasini ochadigan hotkey'lar (qulf ham, sessiya ham; texnik
            // rejimda o'chiq). Gaming klaviaturalarda Windows tugmasi apparat/"game mode"
            // darajasida qulflanib, hook'ga signal bermasligi mumkin — shuning uchun asosiy
            // hotkey Win'siz: Ctrl+Shift+P. Win+P va Ctrl+Shift+F12 ham qabul qilinadi.
            var hotkeyOn = _hotkeyActive?.Invoke() ?? _shouldBlock();
            // Texnik rejimda Win ushlanmaydi (admin Start menyusidan foydalanadi), shuning uchun
            // chiqish uchun faqat Ctrl+Shift+P / Ctrl+Shift+F12
            var exitOn = !hotkeyOn && _exitHotkeyActive?.Invoke() == true;
            if (down && (hotkeyOn || exitOn))
            {
                var ctrlDown = (GetAsyncKeyState(VkControl) & 0x8000) != 0;
                var shiftDown = (GetAsyncKeyState(VkShift) & 0x8000) != 0;
                var hotkey =
                    (k.VkCode == VkP && ctrlDown && shiftDown) ||
                    (hotkeyOn && k.VkCode == VkP && _winDown) ||
                    (k.VkCode == VkF12 && ctrlDown && shiftDown);
                if (hotkey)
                {
                    _onUnlockHotkey?.Invoke();
                    return 1;
                }
            }
            // Win+D — sessiyada Windows ish stoli yo'q (explorer o'chiq), shuning uchun o'zimiz
            // o'yinni yig'ib mijoz ekraniga (launcher) qaytaramiz. Qulfda ishlamaydi.
            if (down && hotkeyOn && _winDown && k.VkCode == VkD && !_shouldBlock())
            {
                _onShowDesktop?.Invoke();
                return 1;
            }
            // Sessiya holatida Win tugmasining o'zini yutamiz (Win+P proyeksiya menyusi chiqmasin)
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
        if (_threadId != 0) PostThreadMessageW(_threadId, WmQuit, IntPtr.Zero, IntPtr.Zero);
        if (_hook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_hook);
            _hook = IntPtr.Zero;
        }
        _thread.Join(2000);
        _ready.Dispose();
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

    [LibraryImport("user32.dll", EntryPoint = "GetMessageW")]
    private static partial int GetMessageW(out NativeMessage msg, IntPtr hWnd, uint min, uint max);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool TranslateMessage(in NativeMessage msg);

    [LibraryImport("user32.dll", EntryPoint = "DispatchMessageW")]
    private static partial IntPtr DispatchMessageW(in NativeMessage msg);

    [LibraryImport("user32.dll", EntryPoint = "PostThreadMessageW", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool PostThreadMessageW(uint idThread, uint msg, IntPtr wParam, IntPtr lParam);

    [LibraryImport("kernel32.dll")]
    private static partial uint GetCurrentThreadId();

    [LibraryImport("kernel32.dll", EntryPoint = "GetModuleHandleW", StringMarshalling = StringMarshalling.Utf16)]
    private static partial IntPtr GetModuleHandle(string lpModuleName);
}
