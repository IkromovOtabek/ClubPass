using System.Runtime.InteropServices;

namespace ClubPass.Shell;

/// <summary>
/// Asosiy monitorning chastotasi (Hz) va o'lchami. O'zgarish dinamik (CDS_UPDATEREGISTRY'siz — ro'yxatga
/// yozilmaydi); birinchi o'zgarishdan oldingi rejim eslab qolinadi va <see cref="Reset"/> da qaytariladi.
/// Ro'yxatda faqat drayver aytgan rejimlar bor, qo'llashdan oldin CDS_TEST bilan tekshiriladi.
/// </summary>
internal static partial class QuickSettings
{
    private const int EnumCurrentSettings = -1;
    private const int EnumRegistrySettings = -2;
    private const uint DmBitsPerPel = 0x40000;
    private const uint DmPelsWidth = 0x80000;
    private const uint DmPelsHeight = 0x100000;
    private const uint DmDisplayFrequency = 0x400000;
    private const uint CdsTest = 0x02;
    private const int DispChangeSuccessful = 0;

    /// <summary>Ro'yxatdagi eng kichik o'lcham (undan pastini mijozga ko'rsatmaymiz)</summary>
    private const int MinWidth = 1024;

    private static DisplayMode? _origDisplay;
    /// <summary>Mijoz panelda tanlagan rejim (sessiya oxirigacha); null — Windows'dagi saqlangan rejim</summary>
    private static volatile DisplayMode? _chosenDisplay;

    /// <summary>Mijoz ekrani uchun kutilgan rejim: panelda tanlangan, bo'lmasa Windows ro'yxatidagi</summary>
    private static DisplayMode? DesktopDisplay()
    {
        if (_chosenDisplay is { } c) return c;
        var dm = NewDevMode();
        if (!EnumDisplaySettings(null, EnumRegistrySettings, ref dm) || dm.PelsWidth == 0 || dm.PelsHeight == 0) return null;
        var mode = new DisplayMode((int)dm.PelsWidth, (int)dm.PelsHeight, (int)dm.DisplayFrequency, (int)dm.BitsPerPel);
        if (mode.Hz <= 1)
        {
            // "uskuna standarti" — shu o'lchamning eng yuqori chastotasi
            var hz = DisplayModes().Where(m => m.Width == mode.Width && m.Height == mode.Height).Select(m => m.Hz).DefaultIfEmpty(60).Max();
            mode = mode with { Hz = hz };
        }
        return mode.Bpp <= 0 ? mode with { Bpp = 32 } : mode;
    }

    /// <summary>Ekran o'yin qoldirgan rejimdami (o'lcham yoki rang chuqurligi ish stolinikidan farq qiladi)</summary>
    public static bool NeedsDesktopDisplay()
    {
        try
        {
            return DesktopDisplay() is { } d && CurrentDisplay() is { } c
                && (c.Width != d.Width || c.Height != d.Height || c.Bpp != d.Bpp);
        }
        catch (Exception)
        {
            return false;
        }
    }

    /// <summary>
    /// Win+D: o'yin yig'ilgach ekran 800×600 kabi rejimda qolgan bo'lsa ish stoli rejimiga qaytarish
    /// (o'yinga qaytilganda u rejimni o'zi qayta o'rnatadi). Fon oqimidan chaqiriladi.
    /// </summary>
    public static void RestoreDesktopDisplay()
    {
        try
        {
            if (NeedsDesktopDisplay() && DesktopDisplay() is { } d) ChangeDisplay(d);
        }
        catch (Exception)
        {
            // drayver rad etdi — oyna baribir hozirgi o'lchamni qoplaydi
        }
    }

    /// <summary>Hozirgi rejim (asosiy monitor) yoki null</summary>
    public static DisplayMode? CurrentDisplay()
    {
        var dm = NewDevMode();
        return EnumDisplaySettings(null, EnumCurrentSettings, ref dm)
            ? new DisplayMode((int)dm.PelsWidth, (int)dm.PelsHeight, (int)dm.DisplayFrequency, (int)dm.BitsPerPel)
            : null;
    }

    /// <summary>Drayver qo'llaydigan barcha rejimlar (hozirgi rang chuqurligida, takrorsiz)</summary>
    public static IReadOnlyList<DisplayMode> DisplayModes()
    {
        var list = new HashSet<DisplayMode>();
        try
        {
            var bpp = CurrentDisplay()?.Bpp ?? 32;
            var dm = NewDevMode();
            for (var i = 0; i < 2000 && EnumDisplaySettings(null, i, ref dm); i++)
            {
                // 0 va 1 — "uskuna standarti", haqiqiy chastota emas
                if (dm.BitsPerPel != bpp || dm.DisplayFrequency <= 1 || dm.PelsWidth < MinWidth) continue;
                list.Add(new DisplayMode((int)dm.PelsWidth, (int)dm.PelsHeight, (int)dm.DisplayFrequency, (int)dm.BitsPerPel));
            }
        }
        catch (Exception)
        {
            // drayver javob bermasa — ro'yxat bo'sh, qator ko'rsatilmaydi
        }
        return [.. list];
    }

    /// <summary>Hozirgi o'lchamdagi chastotalar, kattasidan kichigiga</summary>
    public static IReadOnlyList<int> RefreshRates()
    {
        if (CurrentDisplay() is not { } cur) return [];
        return [.. DisplayModes()
            .Where(m => m.Width == cur.Width && m.Height == cur.Height)
            .Select(m => m.Hz)
            .Distinct()
            .OrderDescending()];
    }

    /// <summary>O'lchamlar, kattasidan kichigiga (eng ko'pi 8 ta)</summary>
    public static IReadOnlyList<(int Width, int Height)> Resolutions() =>
        [.. DisplayModes()
            .Select(m => (m.Width, m.Height))
            .Distinct()
            .OrderByDescending(r => r.Width * r.Height)
            .Take(8)];

    /// <summary>Chastotani almashtirish (o'lcham o'zgarmaydi); false — qo'llanmadi</summary>
    public static bool SetRefreshRate(int hz)
    {
        if (CurrentDisplay() is not { } cur) return false;
        if (cur.Hz == hz) return true;
        return ApplyDisplay(cur with { Hz = hz });
    }

    /// <summary>O'lchamni almashtirish: hozirgi chastota bo'lsa saqlanadi, bo'lmasa shu o'lchamning eng yuqorisi</summary>
    public static bool SetResolution(int width, int height)
    {
        if (CurrentDisplay() is not { } cur) return false;
        if (cur.Width == width && cur.Height == height) return true;
        var rates = DisplayModes().Where(m => m.Width == width && m.Height == height).Select(m => m.Hz).ToList();
        if (rates.Count == 0) return false;
        var hz = rates.Contains(cur.Hz) ? cur.Hz : rates.Max();
        return ApplyDisplay(cur with { Width = width, Height = height, Hz = hz });
    }

    private static bool ApplyDisplay(DisplayMode mode)
    {
        _origDisplay ??= CurrentDisplay();
        if (!ChangeDisplay(mode)) return false;
        _chosenDisplay = mode;
        return true;
    }

    private static bool ChangeDisplay(DisplayMode mode)
    {
        try
        {
            var dm = NewDevMode();
            if (!EnumDisplaySettings(null, EnumCurrentSettings, ref dm)) return false;
            dm.PelsWidth = (uint)mode.Width;
            dm.PelsHeight = (uint)mode.Height;
            dm.DisplayFrequency = (uint)mode.Hz;
            dm.BitsPerPel = (uint)mode.Bpp;
            dm.Fields = DmPelsWidth | DmPelsHeight | DmDisplayFrequency | DmBitsPerPel;
            if (ChangeDisplaySettingsEx(null, ref dm, IntPtr.Zero, CdsTest, IntPtr.Zero) != DispChangeSuccessful) return false;
            return ChangeDisplaySettingsEx(null, ref dm, IntPtr.Zero, 0, IntPtr.Zero) == DispChangeSuccessful;
        }
        catch (Exception)
        {
            return false;
        }
    }

    /// <summary>Sessiya oxiri: ekran rejimini dastlabkisiga qaytarish (<see cref="Reset"/> chaqiradi)</summary>
    private static void ResetDisplay()
    {
        if (_origDisplay is { } o && CurrentDisplay() != o) ChangeDisplay(o);
        _origDisplay = null;
        _chosenDisplay = null;
    }

    private static DevMode NewDevMode() => new() { Size = (ushort)Marshal.SizeOf<DevMode>() };

    /// <summary>DEVMODEW (displey varianti, 220 bayt)</summary>
    [StructLayout(LayoutKind.Sequential)]
    private unsafe struct DevMode
    {
        public fixed char DeviceName[32];
        public ushort SpecVersion;
        public ushort DriverVersion;
        public ushort Size;
        public ushort DriverExtra;
        public uint Fields;
        public int PositionX;
        public int PositionY;
        public uint DisplayOrientation;
        public uint DisplayFixedOutput;
        public short Color;
        public short Duplex;
        public short YResolution;
        public short TTOption;
        public short Collate;
        public fixed char FormName[32];
        public ushort LogPixels;
        public uint BitsPerPel;
        public uint PelsWidth;
        public uint PelsHeight;
        public uint DisplayFlags;
        public uint DisplayFrequency;
        public uint IcmMethod;
        public uint IcmIntent;
        public uint MediaType;
        public uint DitherType;
        public uint Reserved1;
        public uint Reserved2;
        public uint PanningWidth;
        public uint PanningHeight;
    }

    [LibraryImport("user32.dll", EntryPoint = "EnumDisplaySettingsW", StringMarshalling = StringMarshalling.Utf16)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool EnumDisplaySettings(string? deviceName, int modeNum, ref DevMode devMode);

    [LibraryImport("user32.dll", EntryPoint = "ChangeDisplaySettingsExW", StringMarshalling = StringMarshalling.Utf16)]
    private static partial int ChangeDisplaySettingsEx(string? deviceName, ref DevMode devMode, IntPtr hwnd, uint flags, IntPtr param);
}

/// <summary>Monitor rejimi: o'lcham, chastota (Hz), rang chuqurligi</summary>
internal sealed record DisplayMode(int Width, int Height, int Hz, int Bpp);
