using System.Windows;
using ClubPass.Core.Protocol;
using System.Windows.Media;
using System.Windows.Media.Effects;

namespace ClubPass.Shell;

internal enum ThemeLayout
{
    /// <summary>Guruhlar bo'yicha kartalar to'ri (filtr chiplari)</summary>
    Grid,
    /// <summary>Katta 2:3 afishalar, orqada tanlangan o'yinning xira rasmi</summary>
    Posters,
    /// <summary>Chapda guruhlar ro'yxati, o'ngda ixcham to'r</summary>
    Sidebar,
    /// <summary>Tepada 3 ta tavsiya, pastda har guruh gorizontal qator</summary>
    Rows,
    /// <summary>Tepada bitta keng banner, pastda filtr va qiya burchakli kartalar (Arena)</summary>
    Hero,
}

/// <summary>Shablon ta'rifi — `packages/shared/src/pc-themes.ts` bilan bir xil</summary>
internal sealed record ThemeSpec(
    string Key,
    ThemeLayout Layout,
    Color Primary,
    Color Secondary,
    bool Glow,
    double TileWidth,
    double TileRatio,
    bool Angular = false,
    bool Banner = false)
{
    public double TileHeight => Math.Round(TileWidth / TileRatio);

    /// <summary>Kichik karta — nom va tugma ixchamroq</summary>
    public bool Compact => TileWidth < 180;
}

/// <summary>
/// Mijoz ekrani shabloni (`agent.config.theme`). Urg'u ranglari App resurslarida (Accent, Pink,
/// nur effektlari, NeonFrame) o'zgaradi — barcha oynalar shu resurslarga StaticResource bilan
/// bog'langan, shuning uchun resurslar ishga tushishda muzlatilmagan nusxaga almashtiriladi.
/// </summary>
internal static class Themes
{
    private static readonly Dictionary<string, ThemeSpec> Specs = new(StringComparer.Ordinal)
    {
        ["neon"] = new("neon", ThemeLayout.Grid, Rgb(0x22D3EE), Rgb(0xD946EF), true, 210, 0.8),
        ["cinema"] = new("cinema", ThemeLayout.Posters, Rgb(0xF59E0B), Rgb(0xEF4444), false, 250, 2.0 / 3),
        ["library"] = new("library", ThemeLayout.Sidebar, Rgb(0x60A5FA), Rgb(0xA78BFA), false, 170, 2.0 / 3),
        ["showcase"] = new("showcase", ThemeLayout.Rows, Rgb(0xA855F7), Rgb(0xEC4899), true, 190, 2.0 / 3),
        ["minimal"] = new("minimal", ThemeLayout.Grid, Rgb(0xF1F5F9), Rgb(0x94A3B8), false, 150, 3.0 / 4),
        ["arena"] = Hero("arena", 0xFF3B3B, 0xF59E0B, false),
        ["toxic"] = Hero("toxic", 0xA3E635, 0x22C55E, true),
        ["frost"] = Hero("frost", 0x38BDF8, 0xE0F2FE, false),
        ["royal"] = Hero("royal", 0xFACC15, 0xA855F7, false),
        ["synthwave"] = Hero("synthwave", 0xF472B6, 0x8B5CF6, true),
        ["carbon"] = Hero("carbon", 0xE5E7EB, 0xF97316, false),
    };

    /// <summary>Arena uslubi: banner + qiya kartalar, faqat ranglar va nur farq qiladi</summary>
    private static ThemeSpec Hero(string key, int primary, int secondary, bool glow) =>
        new(key, ThemeLayout.Hero, Rgb(primary), Rgb(secondary), glow, 180, 3.0 / 4, Angular: true, Banner: true);

    /// <summary>Tema + egasining moslamalari → yakuniy ta'rif (`resolvePcTheme` bilan bir xil)</summary>
    public static ThemeSpec Resolve(string? key, PcThemeOptions? o)
    {
        var b = Of(key);
        if (o is null) return b;
        return b with
        {
            Primary = Parse(o.Primary) ?? b.Primary,
            Secondary = Parse(o.Secondary) ?? b.Secondary,
            Glow = o.Glow ?? b.Glow,
            Angular = o.Shape is null ? b.Angular : o.Shape == "angular",
            Banner = b.Layout == ThemeLayout.Hero && (o.Banner ?? b.Banner),
            TileWidth = Math.Round(b.TileWidth * o.TileScale),
        };
    }

    private static Color? Parse(string? hex) =>
        hex is { Length: 7 } && int.TryParse(hex.AsSpan(1), System.Globalization.NumberStyles.HexNumber, null, out var v)
            ? Rgb(v)
            : null;

    private static readonly string[] Thawed =
        ["Accent", "AccentSoft", "Pink", "PinkSoft", "CyanGlow", "PinkGlow", "NeonFrame"];

    public static ThemeSpec Current { get; private set; } = Specs["neon"];

    /// <summary>Shablon almashdi (oynalar qayta chiziladi)</summary>
    public static event Action? Changed;

    public static ThemeSpec Of(string? key) =>
        key is not null && Specs.TryGetValue(key, out var s) ? s : Specs["neon"];

    /// <summary>Oynalar yaratilishidan oldin: rang resurslarini o'zgartiriladigan nusxaga almashtiradi</summary>
    public static void Init()
    {
        var r = Application.Current.Resources;
        foreach (var key in Thawed)
        {
            if (r[key] is Freezable f && f.IsFrozen) r[key] = f.CloneCurrentValue();
        }
    }

    public static void Apply(string? key, PcThemeOptions? options = null)
    {
        var next = Resolve(key, options);
        if (next == Current) return;
        Current = next;
        var r = Application.Current.Resources;
        SetBrush(r, "Accent", next.Primary);
        SetBrush(r, "AccentSoft", WithAlpha(next.Primary, 0x33));
        SetBrush(r, "Pink", next.Secondary);
        SetBrush(r, "PinkSoft", WithAlpha(next.Secondary, 0x33));
        SetGlow(r, "CyanGlow", next.Primary, next.Glow ? 0.85 : 0);
        SetGlow(r, "PinkGlow", next.Secondary, next.Glow ? 0.75 : 0);
        if (r["NeonFrame"] is LinearGradientBrush frame && !frame.IsFrozen && frame.GradientStops.Count >= 2)
        {
            frame.GradientStops[0].Color = next.Primary;
            frame.GradientStops[^1].Color = next.Secondary;
        }
        Changed?.Invoke();
    }

    /// <summary>Joriy shakl bo'yicha: qiya (cut px) yoki yumaloq (radius ~0.6·cut) burchak</summary>
    public static void Shape(FrameworkElement el, double cut)
    {
        if (Current.Angular)
        {
            CutCorners(el, cut);
            return;
        }
        var r = Math.Round(cut * 0.6);
        el.SizeChanged += (_, e) =>
            el.Clip = new RectangleGeometry(new Rect(e.NewSize), r, r);
    }

    /// <summary>Arena: qarama-qarshi ikki burchagi qiya kesilgan shakl (o'lchamga moslanadi)</summary>
    public static void CutCorners(FrameworkElement el, double cut)
    {
        el.SizeChanged += (_, e) =>
        {
            var (w, h) = (e.NewSize.Width, e.NewSize.Height);
            var fig = new PathFigure { StartPoint = new Point(0, 0), IsClosed = true };
            foreach (var p in new[]
            {
                new Point(w - cut, 0), new Point(w, cut), new Point(w, h),
                new Point(cut, h), new Point(0, h - cut),
            })
            {
                fig.Segments.Add(new LineSegment(p, false));
            }
            el.Clip = new PathGeometry([fig]);
        };
    }

    public static Color WithAlpha(Color c, byte a) => Color.FromArgb(a, c.R, c.G, c.B);

    private static void SetBrush(ResourceDictionary r, string key, Color c)
    {
        if (r[key] is SolidColorBrush b && !b.IsFrozen) b.Color = c;
        else r[key] = new SolidColorBrush(c);
    }

    private static void SetGlow(ResourceDictionary r, string key, Color c, double opacity)
    {
        if (r[key] is DropShadowEffect e && !e.IsFrozen)
        {
            e.Color = c;
            e.Opacity = opacity;
        }
    }

    private static Color Rgb(int hex) =>
        Color.FromRgb((byte)(hex >> 16), (byte)(hex >> 8), (byte)hex);
}
