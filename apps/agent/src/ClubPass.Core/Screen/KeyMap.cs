namespace ClubPass.Core.Screen;

/// <summary>
/// Brauzerdagi `KeyboardEvent.code` (klaviatura joylashuvidan qat'i nazar jismoniy tugma) →
/// Windows virtual-key kodi. Extended — `KEYEVENTF_EXTENDEDKEY` kerak bo'lgan tugmalar
/// (o'ng Ctrl/Alt, strelkalar, Insert/Delete/Home/End/PageUp/PageDown, Win, NumpadEnter/Divide).
/// </summary>
public static class KeyMap
{
    public readonly record struct Key(ushort Vk, bool Extended);

    private static readonly Dictionary<string, Key> Map = Build();

    public static Key? Find(string? code) =>
        code is not null && Map.TryGetValue(code, out var k) ? k : null;

    private static Dictionary<string, Key> Build()
    {
        var m = new Dictionary<string, Key>(StringComparer.Ordinal);
        for (var c = 'A'; c <= 'Z'; c++) m["Key" + c] = new((ushort)c, false);
        for (var d = 0; d <= 9; d++)
        {
            m["Digit" + d] = new((ushort)('0' + d), false);
            m["Numpad" + d] = new((ushort)(0x60 + d), false);
        }
        for (var i = 1; i <= 24; i++) m["F" + i] = new((ushort)(0x70 + i - 1), false);

        void Add(string code, ushort vk, bool ext = false) => m[code] = new(vk, ext);
        Add("Backspace", 0x08);
        Add("Tab", 0x09);
        Add("Enter", 0x0D);
        Add("NumpadEnter", 0x0D, true);
        Add("ShiftLeft", 0xA0);
        Add("ShiftRight", 0xA1);
        Add("ControlLeft", 0xA2);
        Add("ControlRight", 0xA3, true);
        Add("AltLeft", 0xA4);
        Add("AltRight", 0xA5, true);
        Add("Pause", 0x13);
        Add("CapsLock", 0x14);
        Add("Escape", 0x1B);
        Add("Space", 0x20);
        Add("PageUp", 0x21, true);
        Add("PageDown", 0x22, true);
        Add("End", 0x23, true);
        Add("Home", 0x24, true);
        Add("ArrowLeft", 0x25, true);
        Add("ArrowUp", 0x26, true);
        Add("ArrowRight", 0x27, true);
        Add("ArrowDown", 0x28, true);
        Add("PrintScreen", 0x2C, true);
        Add("Insert", 0x2D, true);
        Add("Delete", 0x2E, true);
        Add("MetaLeft", 0x5B, true);
        Add("MetaRight", 0x5C, true);
        Add("ContextMenu", 0x5D, true);
        Add("NumpadMultiply", 0x6A);
        Add("NumpadAdd", 0x6B);
        Add("NumpadSubtract", 0x6D);
        Add("NumpadDecimal", 0x6E);
        Add("NumpadDivide", 0x6F, true);
        Add("NumLock", 0x90, true);
        Add("ScrollLock", 0x91);
        Add("Semicolon", 0xBA);
        Add("Equal", 0xBB);
        Add("Comma", 0xBC);
        Add("Minus", 0xBD);
        Add("Period", 0xBE);
        Add("Slash", 0xBF);
        Add("Backquote", 0xC0);
        Add("BracketLeft", 0xDB);
        Add("Backslash", 0xDC);
        Add("BracketRight", 0xDD);
        Add("Quote", 0xDE);
        Add("IntlBackslash", 0xE2);
        return m;
    }
}
