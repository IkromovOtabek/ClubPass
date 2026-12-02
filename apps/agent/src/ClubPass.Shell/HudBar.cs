using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace ClubPass.Shell;

/// <summary>
/// Chap tepadagi qator: UZ | RU tili, soat va sana, internet tezligi va ping.
/// Qulf ekranida va o'yinlar ekranida bir xil.
/// </summary>
internal sealed class HudBar : WrapPanel
{
    /// <summary>Barcha oynalar uchun bitta o'lchov</summary>
    public static readonly NetMonitor Net = new();

    private readonly Button _uz;
    private readonly Button _ru;
    private readonly TextBlock _time = new() { FontSize = 15, FontWeight = FontWeights.Bold };
    private readonly TextBlock _date = new() { FontSize = 15, Margin = new Thickness(10, 0, 0, 0) };
    private readonly TextBlock _netIcon = new() { FontSize = 15, Margin = new Thickness(0, 0, 8, 0) };
    private readonly TextBlock _speed = new() { FontSize = 15, FontWeight = FontWeights.Bold };
    private readonly TextBlock _ping = new() { FontSize = 15, Margin = new Thickness(10, 0, 0, 0) };

    public HudBar()
    {
        Orientation = Orientation.Horizontal;
        _uz = LangButton(Texts.Uz);
        _ru = LangButton(Texts.Ru);
        var lang = new StackPanel { Orientation = Orientation.Horizontal };
        lang.Children.Add(_uz);
        lang.Children.Add(_ru);
        Children.Add(Chip(lang));

        _time.Foreground = (Brush)Application.Current.FindResource("Text");
        _date.Foreground = (Brush)Application.Current.FindResource("Muted");
        var clock = new StackPanel { Orientation = Orientation.Horizontal };
        clock.Children.Add(Icon("", "Accent"));
        clock.Children.Add(_time);
        clock.Children.Add(_date);
        Children.Add(Chip(clock));

        _netIcon.FontFamily = (FontFamily)Application.Current.FindResource("IconFont");
        _ping.Foreground = (Brush)Application.Current.FindResource("Muted");
        var net = new StackPanel { Orientation = Orientation.Horizontal };
        net.Children.Add(_netIcon);
        net.Children.Add(_speed);
        net.Children.Add(_ping);
        Children.Add(Chip(net));

        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        timer.Tick += (_, _) => Refresh();
        timer.Start();
        Net.Updated += () => Dispatcher.BeginInvoke(Refresh);
        Texts.Changed += Refresh;
        Refresh();
    }

    public void Refresh()
    {
        var now = DateTime.Now;
        _time.Text = now.ToString("HH:mm", CultureInfo.InvariantCulture);
        _date.Text = Texts.LongDate(now);

        var online = Net.Online;
        _netIcon.Text = online ? "" : "";
        _netIcon.Foreground = (Brush)Application.Current.FindResource(
            !online ? "Danger" : Net.PingMs is < 60 ? "Success" : "Warn");
        _speed.Text = !online
            ? Texts.Get("hud.noInternet")
            : Net.Mbps is { } m ? Texts.Get("hud.mbps", m.ToString("0.0", CultureInfo.InvariantCulture)) : "…";
        _ping.Text = online && Net.PingMs is { } p ? Texts.Get("hud.ping", p) : "";

        var active = (Brush)Application.Current.FindResource("Accent");
        var muted = (Brush)Application.Current.FindResource("Muted");
        _uz.Background = Texts.Language == Texts.Uz ? active : Brushes.Transparent;
        _uz.Foreground = Texts.Language == Texts.Uz ? Brushes.Black : muted;
        _ru.Background = Texts.Language == Texts.Ru ? active : Brushes.Transparent;
        _ru.Foreground = Texts.Language == Texts.Ru ? Brushes.Black : muted;
    }

    private static Button LangButton(string lang)
    {
        var b = new Button
        {
            Content = lang.ToUpperInvariant(),
            Style = (Style)Application.Current.FindResource("ActionButton"),
            FontSize = 12,
            FontWeight = FontWeights.Black,
            Padding = new Thickness(10, 3, 10, 3),
            Margin = new Thickness(0, 0, 2, 0),
        };
        b.Click += (_, _) => Texts.SetLanguage(lang);
        return b;
    }

    private static TextBlock Icon(string glyph, string brush) => new()
    {
        Text = glyph,
        FontFamily = (FontFamily)Application.Current.FindResource("IconFont"),
        FontSize = 15,
        Foreground = (Brush)Application.Current.FindResource(brush),
        Margin = new Thickness(0, 0, 8, 0),
        VerticalAlignment = VerticalAlignment.Center,
    };

    private static Border Chip(UIElement child) => new()
    {
        Child = child,
        Background = new SolidColorBrush(Color.FromArgb(0x4D, 0, 0, 0)),
        BorderBrush = new SolidColorBrush(Color.FromArgb(0x26, 0xFF, 0xFF, 0xFF)),
        BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(18),
        Padding = new Thickness(12, 6, 12, 6),
        Margin = new Thickness(0, 0, 10, 10),
    };
}
