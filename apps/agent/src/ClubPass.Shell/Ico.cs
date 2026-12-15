using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;

namespace ClubPass.Shell;

/// <summary>
/// Shriftsiz ikonka: 24×24 vektor chiziqlar (Path), kerakli o'lchamga masshtablanadi. Kalit — avvalgi
/// Segoe MDL2/Fluent kod nuqtasi (masalan ""), shuning uchun chaqiruv joylari o'zgarmaydi.
/// Ba'zi klub Windows'larida ikonka shrifti bor bo'lsa ham WPF uni ishlatmay, bo'sh kvadrat chiqarardi.
/// </summary>
public sealed class Ico : Viewbox
{
    public static readonly DependencyProperty GlyphProperty = DependencyProperty.Register(
        nameof(Glyph), typeof(string), typeof(Ico), new PropertyMetadata(null, (d, _) => ((Ico)d).Update()));

    public static readonly DependencyProperty ForegroundProperty = DependencyProperty.Register(
        nameof(Foreground), typeof(Brush), typeof(Ico), new PropertyMetadata(Brushes.White, (d, _) => ((Ico)d).Update()));

    public static readonly DependencyProperty SizeProperty = DependencyProperty.Register(
        nameof(Size), typeof(double), typeof(Ico), new PropertyMetadata(16.0, (d, e) => ((Ico)d).Resize((double)e.NewValue)));

    private readonly Path _path = new()
    {
        StrokeStartLineCap = PenLineCap.Round,
        StrokeEndLineCap = PenLineCap.Round,
        StrokeLineJoin = PenLineJoin.Round,
    };

    public Ico()
    {
        Stretch = Stretch.Uniform;
        VerticalAlignment = VerticalAlignment.Center;
        SnapsToDevicePixels = true;
        Child = new Canvas { Width = 24, Height = 24, Children = { _path } };
        Resize(Size);
        Update();
    }

    /// <summary>Ikonka kodi (Segoe MDL2 kod nuqtasi, masalan "")</summary>
    public string? Glyph
    {
        get => (string?)GetValue(GlyphProperty);
        set => SetValue(GlyphProperty, value);
    }

    public Brush Foreground
    {
        get => (Brush)GetValue(ForegroundProperty);
        set => SetValue(ForegroundProperty, value);
    }

    /// <summary>Piksellarda (avvalgi FontSize o'rniga)</summary>
    public double Size
    {
        get => (double)GetValue(SizeProperty);
        set => SetValue(SizeProperty, value);
    }

    /// <summary>Tugma ichidagi ikonka: rangi tugmaning Foreground'idan (holat o'zgarsa ham)</summary>
    public static Ico Bound(string glyph, double size, Control owner)
    {
        var icon = new Ico { Glyph = glyph, Size = size };
        icon.SetBinding(ForegroundProperty, new System.Windows.Data.Binding(nameof(Control.Foreground)) { Source = owner });
        return icon;
    }

    private void Resize(double size)
    {
        Width = size;
        Height = size;
    }

    private void Update()
    {
        var shape = Glyph is { Length: > 0 } g ? IconPaths.Get(g[0]) : null;
        _path.Data = shape?.Geometry;
        _path.StrokeThickness = shape?.Thickness ?? 2;
        _path.Stroke = Foreground;
        Visibility = shape is null ? Visibility.Hidden : Visibility.Visible;
    }
}

internal sealed record IconShape(Geometry Geometry, double Thickness);

/// <summary>
/// 24×24 to'rdagi chiziqli ikonkalar (yumaloq uchlar, qalinlik 2). Nuqta — uzunligi 0.01 chiziq
/// (yumaloq uchi tufayli doira bo'lib chiziladi). Yangi ikonka qo'shilsa — shu yerga.
/// </summary>
internal static class IconPaths
{
    private static readonly Dictionary<char, IconShape> Shapes = new()
    {
        // Wi-Fi / internet bor
        [''] = S("M2 9 A15 15 0 0 1 22 9 M5 12.5 A10 10 0 0 1 19 12.5 M8.5 16 A5 5 0 0 1 15.5 16 M12 20 L12.01 20"),
        // Internet yo'q
        [''] = S("M2 9 A15 15 0 0 1 22 9 M5 12.5 A10 10 0 0 1 19 12.5 M8.5 16 A5 5 0 0 1 15.5 16 M12 20 L12.01 20 M3 3 L21 21"),
        // Yorqinlik
        [''] = S("M8 12 A4 4 0 1 0 16 12 A4 4 0 1 0 8 12 M12 2 V4 M12 20 V22 M4.9 4.9 L6.3 6.3 M17.7 17.7 L19.1 19.1 M2 12 H4 M20 12 H22 M4.9 19.1 L6.3 17.7 M17.7 6.3 L19.1 4.9"),
        // Chetga yashirish (»), ko'rsatish (‹)
        ['\uE76C'] = S("M6 6 L12 12 L6 18 M13 6 L19 12 L13 18"),
        ['\uE76B'] = S("M15 6 L9 12 L15 18"),
        // Pastga / yuqoriga
        [''] = S("M6 9 L12 15 L18 9"),
        [''] = S("M6 15 L12 9 L18 15"),
        // Yopish (X)
        [''] = S("M18 6 L6 18 M6 6 L18 18"),
        // Mikrofon
        [''] = S("M9 5 A3 3 0 0 1 15 5 V12 A3 3 0 0 1 9 12 Z M19 10 V12 A7 7 0 0 1 5 12 V10 M12 19 V22 M8 22 H16"),
        // Yuborish
        [''] = S("M22 2 L11 13 M22 2 L15 22 L11 13 L2 9 Z"),
        // Orqaga
        [''] = S("M19 12 H5 M12 19 L5 12 L12 5"),
        // Tasdiq (galochka)
        [''] = S("M20 6 L9 17 L4 12"),
        // Ovoz o'chiq
        [''] = S("M11 5 L6 9 H2 V15 H6 L11 19 Z M22 9 L16 15 M16 9 L22 15"),
        // Klaviatura
        [''] = S("M2 6 H22 V18 H2 Z M6 10 L6.01 10 M10 10 L10.01 10 M14 10 L14.01 10 M18 10 L18.01 10 M7 14 H17"),
        // Ovoz
        [''] = S("M11 5 L6 9 H2 V15 H6 L11 19 Z M15.5 8.5 A5 5 0 0 1 15.5 15.5 M19 5 A10 10 0 0 1 19 19"),
        // Kalendar (sana)
        [''] = S("M4 5 H20 V20 H4 Z M4 10 H20 M8 3 V7 M16 3 V7"),
        // O'yin pulti
        [''] = S("M6 11 H10 M8 9 V13 M15 12 L15.01 12 M18 10 L18.01 10 M17.3 5 H6.7 A4 4 0 0 0 2.7 8.6 L2 15 A3 3 0 0 0 7.2 17.2 L9 15 H15 L16.8 17.2 A3 3 0 0 0 22 15 L21.3 8.6 A4 4 0 0 0 17.3 5 Z"),
        // Yangilash (kutish)
        [''] = S("M3 12 A9 9 0 0 1 18 5.3 L21 8 M21 3 V8 H16 M21 12 A9 9 0 0 1 6 18.7 L3 16 M3 21 V16 H8"),
        // Kompyuter (ulanish kodi)
        [''] = S("M3 4 H21 V16 H3 Z M8 20 H16 M12 16 V20"),
        // Kod klaviaturasi (bir martalik kod)
        [''] = S("M6 5 L6.01 5 M12 5 L12.01 5 M18 5 L18.01 5 M6 11 L6.01 11 M12 11 L12.01 11 M18 11 L18.01 11 M6 17 L6.01 17 M12 17 L12.01 17 M18 17 L18.01 17 M12 22 L12.01 22", 3.4),
        // Telefon (ilovani yuklab olish)
        [''] = S("M7 2 H17 V22 H7 Z M11 18 H13"),
        // Texnik xizmat (kalit)
        [''] = S("M14.7 6.3 A1 1 0 0 0 14.7 7.7 L16.3 9.3 A1 1 0 0 0 17.7 9.3 L21.47 5.53 A6 6 0 0 1 13.53 13.47 L6.62 20.38 A2.12 2.12 0 0 1 3.62 17.38 L10.53 10.47 A6 6 0 0 1 18.47 2.53 L14.71 6.29 Z"),
        // Soat (kutish, vaqt ogohlantirishi)
        [''] = S("M2 12 A10 10 0 1 0 22 12 A10 10 0 1 0 2 12 M12 6 V12 L16 14"),
        // Qo'ng'iroq (administratorni chaqirish)
        [''] = S("M6 8 A6 6 0 0 1 18 8 C18 15 21 17 21 17 H3 C3 17 6 15 6 8 Z M10.3 21 A1.94 1.94 0 0 0 13.7 21"),
        // Sichqoncha
        [''] = S("M7 9 A5 5 0 0 1 17 9 V15 A5 5 0 0 1 7 15 Z M12 4 V9"),
    };

    public static IconShape? Get(char glyph) => Shapes.GetValueOrDefault(glyph);

    /// <summary>Barcha ma'lum kodlar (test va tekshiruv uchun)</summary>
    public static IEnumerable<char> Known => Shapes.Keys;

    private static IconShape S(string data, double thickness = 2)
    {
        var g = Geometry.Parse(data);
        g.Freeze();
        return new IconShape(g, thickness);
    }
}
