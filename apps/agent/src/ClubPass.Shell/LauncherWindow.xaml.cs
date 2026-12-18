using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// O'yin ish stoli (Neon): mijoz akkauntida Windows qobig'i (explorer) o'rniga shu oyna turadi va faqat
/// admin katalogiga kiritgan o'yin/dasturlarni ochadi. O'yinlar guruhlar bo'yicha (filtr bilan);
/// sichqoncha ustiga kelganda "Ochish" tugmasi chiqadi. Texnik rejimda Explorer'ni ochish mumkin.
/// </summary>
public partial class LauncherWindow : Window
{
    /// <summary>Shablonning asosiy va ikkinchi urg'u rangi (neon: ko'k va pushti)</summary>
    private static Color Cyan => Themes.Current.Primary;
    private static Color Pink => Themes.Current.Secondary;
    /// <summary>O'yin kartasi chekkasi (hover'da kartaning rangiga o'tadi)</summary>
    private static readonly Color TileBorder = Color.FromArgb(0x47, 0xFF, 0xFF, 0xFF);

    private IReadOnlyList<CatalogGame> _games = [];
    private CatalogPayload _catalog = CatalogPayload.Empty;
    /// <summary>null — hammasi; "" — guruhsizlar</summary>
    private string? _filter;
    private ShellView _view = new();
    private string? _background;

    public LauncherWindow()
    {
        InitializeComponent();
        HudHost.Content = new HudBar();
        Cover();
        Texts.Changed += () =>
        {
            Render(_view);
            Rebuild();
        };
        Themes.Changed += Rebuild;
        UpdateClock();
        var clock = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(10) };
        clock.Tick += (_, _) => UpdateClock();
        clock.Start();
        // Ochiq dasturlar qatori: ko'rinib turganda yangilanadi (o'yin ochildi/yopildi/yig'ildi)
        var running = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(1.5) };
        running.Tick += (_, _) => RefreshRunning();
        running.Start();
        Activated += (_, _) => RefreshRunning();
        // O'yin ekran o'lchamini o'zgartirsa/qaytarsa — mijoz ekrani yangi o'lchamni to'liq qoplasin
        Microsoft.Win32.SystemEvents.DisplaySettingsChanged += (_, _) => Dispatcher.BeginInvoke(Cover);
    }

    private string _runningKey = "";

    private void RefreshRunning()
    {
        if (!IsVisible) return;
        var items = OpenWindows.List();
        var key = string.Join("|", items.Select(i => i.Handle.ToInt64() + ":" + i.Title + ":" + i.Hung));
        if (key == _runningKey) return;
        _runningKey = key;
        RunningBar.Children.Clear();
        foreach (var item in items)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal };
            if (item.Icon is not null)
                row.Children.Add(new Image { Source = item.Icon, Width = 20, Height = 20, Margin = new Thickness(0, 0, 8, 0) });
            row.Children.Add(new TextBlock
            {
                Text = item.Hung ? item.Title + " — " + Texts.Get("launcher.hung") : item.Title,
                MaxWidth = 220,
                TextTrimming = TextTrimming.CharacterEllipsis,
                VerticalAlignment = VerticalAlignment.Center,
            });
            var button = new Button
            {
                Content = row,
                Style = (Style)FindResource("ChipButton"),
                Padding = new Thickness(10, 6, 12, 6),
                Margin = new Thickness(0, 0, 8, 0),
                ToolTip = item.Title,
            };
            var handle = item.Handle;
            button.Click += (_, _) => OpenWindows.Restore(handle);
            RunningBar.Children.Add(button);
        }
        RunningFrame.Visibility = items.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void UpdateClock() =>
        ClockText.Text = DateTime.Now.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture);

    public void Render(ShellView v)
    {
        _view = v;
        if (v.Background != _background)
        {
            _background = v.Background;
            Body.Background = Backgrounds.Create(v.Background, v.ServerUrl);
        }
        ClubText.Text = (v.ClubName ?? "ClubPass").ToUpperInvariant();
        EmptyText.Text = Texts.Get("launcher.empty");
        ExplorerButton.Content = Texts.Get("launcher.explorer");
        RunningLabel.Text = Texts.Get("launcher.running");
        TechBar.Visibility = v.Mode == ShellMode.TechMode ? Visibility.Visible : Visibility.Collapsed;
    }

    public void SetCatalog(CatalogPayload catalog)
    {
        _catalog = catalog;
        _games = catalog.Games;
        Rebuild();
    }

    /// <summary>Ish stoli sifatida — boshqa oynalar ostida, butun ekranda</summary>
    public void Cover()
    {
        // Butun ekran (WorkArea emas): Pusk paneli yashirilsa ham uning joyi bo'sh qolmasin
        Left = 0;
        Top = 0;
        Width = SystemParameters.PrimaryScreenWidth;
        Height = SystemParameters.PrimaryScreenHeight;
    }

    /// <summary>Guruhlar katalog tartibida; guruhsizlar oxirida "Boshqa"</summary>
    private List<(string Key, List<CatalogGame> Games)> Groups()
    {
        var groups = new List<(string Key, List<CatalogGame> Games)>();
        foreach (var g in _games)
        {
            var key = g.Group ?? "";
            var i = groups.FindIndex(x => x.Key == key);
            if (i < 0) groups.Add((key, [g]));
            else groups[i].Games.Add(g);
        }
        return groups.OrderBy(g => g.Key.Length == 0 ? 1 : 0).ToList();
    }

    private void Rebuild()
    {
        var spec = Themes.Current;
        var groups = Groups();
        if (_filter is not null && groups.All(g => g.Key != _filter)) _filter = null;

        // Filtr: to'r/afisha — chiplar tepada; kutubxona — chapda ro'yxat; vitrina — filtrsiz
        Filters.Children.Clear();
        SideNav.Children.Clear();
        var chips = groups.Count > 1 && spec.Layout is ThemeLayout.Grid or ThemeLayout.Posters or ThemeLayout.Hero;
        Filters.Visibility = chips ? Visibility.Visible : Visibility.Collapsed;
        if (chips)
        {
            Filters.Children.Add(FilterChip(null, Texts.Get("launcher.all")));
            foreach (var (key, _) in groups) Filters.Children.Add(FilterChip(key, GroupName(key)));
        }
        var nav = spec.Layout == ThemeLayout.Sidebar && _games.Count > 0;
        SideNavFrame.Visibility = nav ? Visibility.Visible : Visibility.Collapsed;
        if (nav)
        {
            SideNav.Children.Add(NavItem(null, Texts.Get("launcher.all"), _games.Count));
            foreach (var (key, games) in groups) SideNav.Children.Add(NavItem(key, GroupName(key), games.Count));
        }
        if (spec.Layout == ThemeLayout.Rows) _filter = null;

        // Juft kartalar ikkinchi urg'u rangida
        var pink = new Dictionary<CatalogGame, bool>(ReferenceEqualityComparer.Instance);
        for (var i = 0; i < _games.Count; i++) pink[_games[i]] = i % 2 == 1;

        Sections.Children.Clear();
        if (spec.Layout == ThemeLayout.Rows && _games.Count > 0)
        {
            // Vitrina: katalog tartibida birinchi 3 ta o'yin — katta tavsiya kartalari
            var hero = new System.Windows.Controls.Primitives.UniformGrid { Columns = 3, Margin = new Thickness(0, 6, 0, 8) };
            foreach (var game in _games.Take(3)) hero.Children.Add(FeaturedCard(game, pink[game]));
            Sections.Children.Add(hero);
        }
        // Admin bannerlari (karusel) — har qanday shablonda tepada, filtr uning ostida; GAME «O'ynash»
        // o'sha o'yinni ochadi. Banner sozlanmagan Arena'da — eskicha birinchi o'yin keng banneri
        var banners = _catalog.LauncherBanners;
        if (banners.Count > 0)
        {
            BannerHost.Content = new BannerCarousel(banners, _catalog.BannerInterval, _view.ServerUrl, 230, b =>
            {
                if (_games.FirstOrDefault(g => g.Id == b.GameId) is { } game) Launch(game);
            })
            { Margin = new Thickness(0, 6, 0, 0) };
        }
        else if (spec.Layout == ThemeLayout.Hero && spec.Banner && _games.Count > 0) BannerHost.Content = HeroBanner(_games[0]);
        else BannerHost.Content = null;
        foreach (var (key, games) in groups)
        {
            if (_filter is not null && key != _filter) continue;
            if (spec.Layout == ThemeLayout.Rows)
            {
                Sections.Children.Add(SectionHeader(groups.Count > 1 ? GroupName(key) : Texts.Get("launcher.all"), games.Count));
                var row = new WrapPanel { Margin = new Thickness(0, 0, 0, 12) };
                foreach (var game in games) row.Children.Add(Tile(game, pink[game]));
                Sections.Children.Add(row);
                continue;
            }
            if (groups.Count > 1) Sections.Children.Add(SectionHeader(GroupName(key), games.Count));
            var wrap = new WrapPanel { Margin = new Thickness(0, 0, 0, 12) };
            foreach (var game in games) wrap.Children.Add(Tile(game, pink[game]));
            Sections.Children.Add(wrap);
        }
        EmptyText.Visibility = _games.Count == 0 ? Visibility.Visible : Visibility.Collapsed;

        // Kinoteatr: orqada birinchi rasmli o'yin (sichqoncha kelganda — o'sha o'yin)
        if (spec.Layout == ThemeLayout.Posters) SetBackdrop(_games.FirstOrDefault(g => g.IconUrl is not null));
        else SetBackdrop(null);
    }

    private string? _backdropUrl;

    private void SetBackdrop(CatalogGame? game)
    {
        var uri = game is null ? null : Backgrounds.ImageUri(game.IconUrl, _view.ServerUrl);
        if (uri is null || Themes.Current.Layout != ThemeLayout.Posters)
        {
            Backdrop.Visibility = Visibility.Collapsed;
            Backdrop.Source = null;
            _backdropUrl = null;
            return;
        }
        if (uri.AbsoluteUri == _backdropUrl) return;
        _backdropUrl = uri.AbsoluteUri;
        try
        {
            Backdrop.Source = new BitmapImage(uri);
            Backdrop.Visibility = Visibility.Visible;
        }
        catch (Exception)
        {
            Backdrop.Visibility = Visibility.Collapsed;
        }
    }

    /// <summary>Kutubxona: chap ro'yxatdagi guruh (nom va o'yinlar soni)</summary>
    private Button NavItem(string? key, string label, int count)
    {
        var active = _filter == key;
        // Tugma shabloni kontentni markazlaydi — kenglik qat'iy (ro'yxat 240 − ichki chekinishlar)
        var dock = new DockPanel { LastChildFill = true, Width = 186 };
        var n = new TextBlock
        {
            Text = count.ToString(System.Globalization.CultureInfo.InvariantCulture),
            FontSize = 14,
            Foreground = new SolidColorBrush(Color.FromArgb(0x73, 0xFF, 0xFF, 0xFF)),
            VerticalAlignment = VerticalAlignment.Center,
        };
        DockPanel.SetDock(n, Dock.Right);
        dock.Children.Add(n);
        dock.Children.Add(new TextBlock
        {
            Text = label,
            FontSize = 17,
            FontWeight = FontWeights.SemiBold,
            TextTrimming = TextTrimming.CharacterEllipsis,
            Foreground = active ? new SolidColorBrush(Cyan) : (Brush)FindResource("Text"),
        });
        var b = new Button
        {
            Content = dock,
            Style = (Style)FindResource("ChipButton"),
            Padding = new Thickness(14, 10, 14, 10),
            Margin = new Thickness(0, 0, 0, 4),
            Background = active ? new SolidColorBrush(Themes.WithAlpha(Cyan, 0x33)) : Brushes.Transparent,
            BorderBrush = Brushes.Transparent,
        };
        b.Click += (_, _) =>
        {
            _filter = key;
            Rebuild();
        };
        return b;
    }

    /// <summary>Vitrina: katta gorizontal tavsiya kartasi (xira fon + muqova, nom, «Ochish»)</summary>
    private Border FeaturedCard(CatalogGame game, bool pink)
    {
        var color = pink ? Pink : Cyan;
        var content = new Grid { Height = 220 };
        content.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(160) });
        content.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        if (Backgrounds.ImageUri(game.IconUrl, _view.ServerUrl) is { } uri)
        {
            try
            {
                var bmp = new BitmapImage(uri);
                var blur = new Image { Source = bmp, Stretch = Stretch.UniformToFill, Opacity = 0.45, Effect = new BlurEffect { Radius = 30 } };
                Grid.SetColumnSpan(blur, 2);
                content.Children.Add(blur);
                var cover = new Image { Source = bmp, Stretch = Stretch.UniformToFill, Margin = new Thickness(18, 18, 0, 18) };
                RenderOptions.SetBitmapScalingMode(cover, BitmapScalingMode.HighQuality);
                var coverClip = new RectangleGeometry { RadiusX = 10, RadiusY = 10 };
                cover.Clip = coverClip;
                cover.SizeChanged += (_, e) => coverClip.Rect = new Rect(e.NewSize);
                content.Children.Add(cover);
            }
            catch (Exception)
            {
                // rasm yuklanmasa — faqat nom
            }
        }
        var shade = new Border
        {
            Background = new LinearGradientBrush(Color.FromArgb(0x10, 0, 0, 0), Color.FromArgb(0xC0, 0, 0, 0), 0),
        };
        Grid.SetColumnSpan(shade, 2);
        content.Children.Add(shade);

        var info = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(22, 0, 18, 0) };
        if (game.Group is { Length: > 0 } group)
        {
            info.Children.Add(new TextBlock
            {
                Text = group.ToUpperInvariant(),
                FontSize = 13,
                Foreground = new SolidColorBrush(Pink),
                Margin = new Thickness(0, 0, 0, 6),
            });
        }
        info.Children.Add(new TextBlock
        {
            Text = game.Name,
            FontSize = 24,
            FontWeight = FontWeights.Black,
            TextWrapping = TextWrapping.Wrap,
            MaxHeight = 64,
            TextTrimming = TextTrimming.CharacterEllipsis,
        });
        var open = new Button
        {
            Style = (Style)FindResource("ActionButton"),
            Background = new SolidColorBrush(color),
            Foreground = Brushes.Black,
            Padding = new Thickness(20, 9, 20, 9),
            FontSize = 16,
            FontWeight = FontWeights.Bold,
            Margin = new Thickness(0, 14, 0, 0),
            HorizontalAlignment = HorizontalAlignment.Left,
            Content = "▶  " + Texts.Get("launcher.open"),
        };
        open.Click += (_, _) => Launch(game);
        info.Children.Add(open);
        Grid.SetColumn(info, 1);
        content.Children.Add(info);

        var clip = new RectangleGeometry { RadiusX = 15, RadiusY = 15 };
        content.Clip = clip;
        content.SizeChanged += (_, e) => clip.Rect = new Rect(e.NewSize);
        var border = new SolidColorBrush(TileBorder);
        var card = new Border
        {
            Margin = new Thickness(0, 0, 18, 0),
            CornerRadius = new CornerRadius(16),
            BorderThickness = new Thickness(1),
            BorderBrush = border,
            Background = new SolidColorBrush(Color.FromArgb(0x0A, 0xFF, 0xFF, 0xFF)),
            SnapsToDevicePixels = true,
            Child = content,
        };
        card.MouseEnter += (_, _) => border.Color = color;
        card.MouseLeave += (_, _) => border.Color = TileBorder;
        return card;
    }

    /// <summary>Arena: keng banner — xira muqova fon, o'ngda muqova, chapda guruh, nom va «O'ynash»</summary>
    private Border HeroBanner(CatalogGame game)
    {
        var content = new Grid
        {
            Height = 230,
            Background = new LinearGradientBrush(Themes.WithAlpha(Cyan, 0x66), Themes.WithAlpha(Pink, 0x66), 0),
        };
        if (Backgrounds.ImageUri(game.IconUrl, _view.ServerUrl) is { } uri)
        {
            try
            {
                var bmp = new BitmapImage(uri);
                content.Children.Add(new Image { Source = bmp, Stretch = Stretch.UniformToFill, Opacity = 0.6, Effect = new BlurEffect { Radius = 40 } });
                var cover = new Image
                {
                    Source = bmp,
                    Stretch = Stretch.UniformToFill,
                    Width = 145,
                    Margin = new Thickness(0, 18, 40, 18),
                    HorizontalAlignment = HorizontalAlignment.Right,
                };
                RenderOptions.SetBitmapScalingMode(cover, BitmapScalingMode.HighQuality);
                Themes.Shape(cover, 14);
                content.Children.Add(cover);
            }
            catch (Exception)
            {
                // rasm yuklanmasa — faqat rang fon
            }
        }
        content.Children.Add(new Border
        {
            Background = new LinearGradientBrush(
                [
                    new GradientStop(Color.FromArgb(0xE6, 0, 0, 0), 0),
                    new GradientStop(Color.FromArgb(0x8C, 0, 0, 0), 0.5),
                    new GradientStop(Colors.Transparent, 1),
                ],
                0),
        });

        var info = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(36, 0, 220, 0) };
        if (game.Group is { Length: > 0 } group)
        {
            info.Children.Add(new Border
            {
                Background = new SolidColorBrush(Cyan),
                Padding = new Thickness(10, 4, 10, 4),
                HorizontalAlignment = HorizontalAlignment.Left,
                Child = new TextBlock { Text = group.ToUpperInvariant(), FontSize = 13, FontWeight = FontWeights.Bold, Foreground = Brushes.Black },
            });
        }
        info.Children.Add(new TextBlock
        {
            Text = game.Name.ToUpperInvariant(),
            FontSize = 48,
            FontWeight = FontWeights.Black,
            FontStyle = FontStyles.Italic,
            TextTrimming = TextTrimming.CharacterEllipsis,
            Margin = new Thickness(0, 10, 0, 0),
        });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 18, 0, 0) };
        var play = new Button
        {
            Style = (Style)FindResource("ActionButton"),
            Background = new SolidColorBrush(Cyan),
            Foreground = Brushes.Black,
            Padding = new Thickness(34, 12, 34, 12),
            FontSize = 18,
            FontWeight = FontWeights.Black,
            Content = "▶  " + Texts.Get("launcher.play"),
        };
        play.Click += (_, _) => Launch(game);
        Themes.Shape(play, 12);
        buttons.Children.Add(play);
        buttons.Children.Add(new Border
        {
            Margin = new Thickness(12, 0, 0, 0),
            Padding = new Thickness(20, 0, 20, 0),
            BorderThickness = new Thickness(1),
            BorderBrush = new SolidColorBrush(Color.FromArgb(0x4D, 0xFF, 0xFF, 0xFF)),
            Background = new SolidColorBrush(Color.FromArgb(0x4D, 0, 0, 0)),
            Child = new TextBlock
            {
                Text = Texts.Get("launcher.gamesCount", _games.Count),
                FontSize = 16,
                FontWeight = FontWeights.SemiBold,
                VerticalAlignment = VerticalAlignment.Center,
            },
        });
        info.Children.Add(buttons);
        content.Children.Add(info);

        Themes.Shape(content, 34);
        return new Border { Margin = new Thickness(0, 6, 0, 0), Child = content };
    }

    private static string GroupName(string key) => key.Length == 0 ? Texts.Get("launcher.other") : key;

    private Button FilterChip(string? key, string label)
    {
        var active = _filter == key;
        var b = new Button
        {
            Content = label,
            Style = (Style)FindResource("ChipButton"),
            FontSize = 17,
            FontWeight = FontWeights.SemiBold,
            Padding = new Thickness(20, 9, 20, 9),
            Background = active ? new SolidColorBrush(Cyan) : Brushes.Transparent,
            Foreground = active ? Brushes.Black : (Brush)FindResource("Muted"),
            BorderBrush = active ? new SolidColorBrush(Cyan) : new SolidColorBrush(Color.FromArgb(0x26, 0xFF, 0xFF, 0xFF)),
        };
        if (Themes.Current.Angular) Themes.CutCorners(b, 8);
        if (active && Themes.Current.Glow) b.Effect = new DropShadowEffect { Color = Cyan, BlurRadius = 16, ShadowDepth = 0, Opacity = 0.7 };
        b.Click += (_, _) =>
        {
            _filter = key;
            Rebuild();
        };
        return b;
    }

    private static DockPanel SectionHeader(string title, int count)
    {
        var dock = new DockPanel { Margin = new Thickness(0, 20, 0, 14), LastChildFill = true };
        var name = new TextBlock { Text = title.ToUpperInvariant(), FontSize = 20, FontWeight = FontWeights.Black };
        var n = new TextBlock
        {
            Text = count.ToString(System.Globalization.CultureInfo.InvariantCulture),
            FontSize = 14,
            Foreground = new SolidColorBrush(Color.FromArgb(0x73, 0xFF, 0xFF, 0xFF)),
            Margin = new Thickness(12, 0, 12, 0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        DockPanel.SetDock(name, Dock.Left);
        DockPanel.SetDock(n, Dock.Left);
        dock.Children.Add(name);
        dock.Children.Add(n);
        dock.Children.Add(new Border
        {
            Height = 1,
            VerticalAlignment = VerticalAlignment.Center,
            Background = new LinearGradientBrush(Themes.WithAlpha(Cyan, 0x66), Colors.Transparent, 0),
        });
        return dock;
    }

    /// <summary>
    /// Karta rasmi: nisbati kartaga mos rasm kartani to'liq qoplaydi; mos kelmasa (2:3 muqova,
    /// gorizontal banner, kvadrat logo) — rasm butunligicha ko'rinadi, atrofi xira nusxa bilan
    /// to'ladi (`gameCoverNeedsContain` — shared bilan bir xil).
    /// Rasm bo'lsa gamepad belgisi chizilmaydi.
    /// </summary>
    private static void AddCover(Grid content, UIElement placeholder, BitmapImage bmp, double cardRatio)
    {
        var fill = new Image { Source = bmp, Stretch = Stretch.UniformToFill };
        var fit = new Image { Source = bmp, Stretch = Stretch.Uniform, Visibility = Visibility.Collapsed };
        // Katta rasm kichik kartaga tushganda donador bo'lmasin
        RenderOptions.SetBitmapScalingMode(fill, BitmapScalingMode.HighQuality);
        RenderOptions.SetBitmapScalingMode(fit, BitmapScalingMode.HighQuality);
        content.Children.Insert(0, fit);
        content.Children.Insert(0, fill);
        // Rasm bor — gamepad belgisi ko'rinmaydi; faqat yuklab bo'lmasa qaytadi
        placeholder.Visibility = Visibility.Collapsed;
        bmp.DownloadFailed += (_, _) => placeholder.Visibility = Visibility.Visible;

        void Apply()
        {
            if (bmp.PixelWidth <= 0 || bmp.PixelHeight <= 0) return;
            var ratio = (double)bmp.PixelWidth / bmp.PixelHeight;
            if (cardRatio <= 0 || Math.Abs(ratio / cardRatio - 1) <= 0.08) return;
            fill.Effect = new BlurEffect { Radius = 24 };
            fill.Opacity = 0.6;
            fit.Visibility = Visibility.Visible;
        }

        if (bmp.IsDownloading) bmp.DownloadCompleted += (_, _) => Apply();
        else Apply();
    }

    /// <summary>Neon kartochka: ikonka yoki gamepad belgisi, pastda nom; hover — "Ochish"</summary>
    private Border Tile(CatalogGame game, bool pink)
    {
        var spec = Themes.Current;
        var color = pink ? Pink : Cyan;
        var content = new Grid();

        var placeholder = new Ico
        {
            Glyph = "",
            Size = 72,
            Foreground = new SolidColorBrush(Color.FromArgb(0x55, color.R, color.G, color.B)),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 0, 40),
        };
        content.Children.Add(placeholder);
        if (Backgrounds.ImageUri(game.IconUrl, _view.ServerUrl) is { } iconUri)
        {
            try
            {
                AddCover(content, placeholder, new BitmapImage(iconUri), spec.TileRatio);
            }
            catch (Exception)
            {
                // ikonka yuklanmasa — belgi qoladi
            }
        }
        content.Children.Add(new Border
        {
            VerticalAlignment = VerticalAlignment.Bottom,
            Padding = spec.Compact ? new Thickness(10, 34, 10, 10) : new Thickness(16, 40, 16, 14),
            Background = new LinearGradientBrush(Colors.Transparent, Color.FromArgb(0xCC, 0, 0, 0), 90),
            Child = new TextBlock
            {
                Text = game.Name,
                FontSize = spec.Compact ? 14 : 18,
                FontWeight = FontWeights.Bold,
                TextWrapping = TextWrapping.Wrap,
                MaxHeight = spec.Compact ? 40 : 50,
                TextTrimming = TextTrimming.CharacterEllipsis,
            },
        });

        var open = new Button
        {
            Style = (Style)FindResource("ActionButton"),
            Background = new SolidColorBrush(color),
            Foreground = Brushes.Black,
            Padding = spec.Compact ? new Thickness(14, 8, 14, 8) : new Thickness(24, 12, 24, 12),
            FontSize = spec.Compact ? 14 : 17,
            FontWeight = FontWeights.Bold,
            Effect = spec.Glow ? new DropShadowEffect { Color = color, BlurRadius = 24, ShadowDepth = 0, Opacity = 0.85 } : null,
            Content = "▶  " + Texts.Get("launcher.open"),
        };
        open.Click += (_, _) => Launch(game);
        var overlay = new Grid
        {
            Background = new SolidColorBrush(Color.FromArgb(0x8C, 0, 0, 0)),
            Visibility = Visibility.Collapsed,
        };
        overlay.Children.Add(open);
        open.HorizontalAlignment = HorizontalAlignment.Center;
        open.VerticalAlignment = VerticalAlignment.Center;
        content.Children.Add(overlay);

        // Chekka: barcha kartada bir xil, ingichka va tiniq (nursiz — DropShadow chiziqni xiralashtiradi)
        var border = new SolidColorBrush(TileBorder);
        // Rasm burchaklari ramkadan chiqmasin: ichki qism ham yumaloq kesiladi
        var r = spec.Angular ? 0 : 13;
        var clip = new RectangleGeometry { RadiusX = r, RadiusY = r };
        content.Clip = clip;
        content.SizeChanged += (_, e) => clip.Rect = new Rect(e.NewSize);
        // Arena: burchaklar qiya kesiladi (ramka ham shu shaklda)
        var angular = spec.Angular;
        var tile = new Border
        {
            Width = spec.TileWidth,
            Height = spec.TileHeight,
            Margin = spec.Compact ? new Thickness(0, 0, 16, 16) : new Thickness(0, 0, 22, 22),
            CornerRadius = new CornerRadius(angular ? 0 : 14),
            BorderThickness = new Thickness(angular ? 2 : 1),
            BorderBrush = border,
            Background = new SolidColorBrush(Color.FromArgb(0x0A, 0xFF, 0xFF, 0xFF)),
            SnapsToDevicePixels = true,
            UseLayoutRounding = true,
            Child = content,
            Cursor = System.Windows.Input.Cursors.Hand,
            ToolTip = game.Name,
        };
        if (angular) Themes.CutCorners(tile, 18);
        tile.MouseEnter += (_, _) =>
        {
            overlay.Visibility = Visibility.Visible;
            border.Color = color;
            if (spec.Layout == ThemeLayout.Posters && game.IconUrl is not null) SetBackdrop(game);
        };
        tile.MouseLeave += (_, _) =>
        {
            overlay.Visibility = Visibility.Collapsed;
            border.Color = TileBorder;
        };
        return tile;
    }

    private void Launch(CatalogGame game)
    {
        if (!File.Exists(game.ExePath))
        {
            MessageBox.Show(Texts.Get("launcher.notInstalled", game.Name), Texts.Get("confirm.title"));
            return;
        }
        // O'yin allaqachon ochiq bo'lsa (Win+D bilan yig'ilgan) — yangisini ochmaymiz, o'shanga qaytamiz
        if (TryReturnToRunning(game.ExePath))
        {
            ShowLaunchMessage("▶ " + game.Name);
            return;
        }
        try
        {
            var p = Process.Start(new ProcessStartInfo(game.ExePath, game.Args ?? "")
            {
                UseShellExecute = true,
                WorkingDirectory = Path.GetDirectoryName(game.ExePath) ?? "",
            });
            ShowLaunchMessage("▶ " + game.Name);
            // Kiosk: o'yin oynasini old planga chiqaramiz — aks holda Shell (launcher)
            // foreground qolib, klaviatura (va raw/DirectInput) o'yinga bormaydi.
            if (p is not null) BringGameToFront(p);
        }
        catch (Exception e)
        {
            MessageBox.Show(Texts.Get("launcher.failed", game.Name) + "\n" + e.Message, Texts.Get("confirm.title"));
        }
    }

    private System.Windows.Threading.DispatcherTimer? _launchMessageTimer;

    /// <summary>"▶ O'yin" yozuvi 5 s ko'rinib yo'qoladi — doimiy qolib, kartalar ostida turmasin.</summary>
    private void ShowLaunchMessage(string text)
    {
        LaunchMessage.Text = text;
        _launchMessageTimer?.Stop();
        _launchMessageTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(5) };
        _launchMessageTimer.Tick += (_, _) =>
        {
            _launchMessageTimer?.Stop();
            LaunchMessage.Text = "";
        };
        _launchMessageTimer.Start();
    }

    /// <summary>
    /// Shu exe'dan ishlayotgan, oynasi bor jarayon bo'lsa — oynasini tiklab (yig'ilgan bo'lsa)
    /// old planga chiqaradi. Yo'l bo'yicha solishtiriladi (bir xil nomli boshqa dastur emas).
    /// </summary>
    private static bool TryReturnToRunning(string exePath)
    {
        Process[] list;
        try { list = Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exePath)); }
        catch { return false; }
        try
        {
            foreach (var p in list)
            {
                try
                {
                    var h = p.MainWindowHandle;
                    if (h == IntPtr.Zero) continue;
                    // MainModule anti-cheat (EAC/BattlEye) yoki admin huquqli o'yinda "Access denied" beradi —
                    // shunda o'yin topilmay, ikkinchi nusxasi ochilib qolardi (boshidan). Limited so'rov bunda ham ishlaydi.
                    var path = ImagePath(p.Id);
                    if (path is not null && !string.Equals(Path.GetFullPath(path), Path.GetFullPath(exePath), StringComparison.OrdinalIgnoreCase))
                        continue;
                    AllowSetForegroundWindow(-1);
                    if (IsIconic(h)) ShowWindowAsync(h, SwRestore);
                    SetForegroundWindow(h);
                    return true;
                }
                catch
                {
                    // 32/64-bit yoki ruxsat — keyingisini ko'ramiz
                }
            }
        }
        finally
        {
            foreach (var p in list) p.Dispose();
        }
        return false;
    }

    private bool _showingDesktop;

    /// <summary>
    /// Win+D: old plandagi begona oynani (o'yin) yig'adi va mijoz ekranini ko'rsatadi.
    /// O'yin yopilmaydi — kartasini bosganda unga qaytiladi. Hammasi fon oqimida va
    /// ShowWindowAsync bilan: o'yin xabar tsikli band/qotgan bo'lsa ham UI oqimi kutib qolmaydi.
    /// Eski o'yinlar ekranni (masalan 800×600) o'zgartirib, yig'ilganda qaytarmaydi — mijoz
    /// ekrani kesilib chiqmasligi uchun rejim ish stoli o'lchamiga qaytariladi, oyna qayta qoplanadi.
    /// </summary>
    public void ShowDesktop()
    {
        if (!IsVisible || _showingDesktop) return;
        _showingDesktop = true;
        var fg = GetForegroundWindow();
        var self = (uint)Environment.ProcessId;
        // Alt+Tab kabi: avval fokusni o'zimizga olamiz — to'laekran o'yin fokusni yo'qotganini o'zi
        // sezib, o'zini to'g'ri yig'adi va ekran rejimini qaytaradi (o'yinlar shu yo'lni yaxshi biladi).
        // Tashqaridan SW_MINIMIZE va rejimni majburan almashtirish ba'zi o'yinlarni qayta yuklab,
        // boshidan boshlatardi.
        Cover();
        Activate();
        Task.Run(() =>
        {
            try
            {
                if (fg != IntPtr.Zero && GetWindowThreadProcessId(fg, out var pid) != 0 && pid != self)
                {
                    Thread.Sleep(300);
                    // Oddiy oynali o'yinni yig'MAYMIZ: mijoz ekrani Activate() bilan uning ustiga chiqadi.
                    // Tashqaridan yig'ish eski dvigatellarni (GoldSrc — CS 1.6) qaytishda qotirib qo'yardi.
                    // Faqat "har doim ustda" (topmost) oynani yig'amiz — aks holda u ekranni yopib turadi.
                    if (IsWindow(fg) && !IsIconic(fg) && (GetWindowLongPtr(fg, GwlExStyle).ToInt64() & WsExTopmost) != 0)
                        ShowWindowAsync(fg, SwShowMinNoActive);
                    // To'laekran o'yin rejimni o'zi qaytarishi uchun kutamiz (~2 s)
                    for (var i = 0; i < 20 && QuickSettings.NeedsDesktopDisplay(); i++) Thread.Sleep(100);
                }
                // O'yin baribir qaytarmagan bo'lsa (eski 800×600 o'yinlar) — oxirgi chora
                QuickSettings.RestoreDesktopDisplay();
            }
            catch (Exception)
            {
                // oyna yo'qolgan / drayver javob bermadi — baribir mijoz ekraniga qaytamiz
            }
            finally
            {
                Dispatcher.BeginInvoke(() =>
                {
                    _showingDesktop = false;
                    Cover();
                    Activate();
                });
            }
        });
    }

    /// <summary>Jarayon exe yo'li (PROCESS_QUERY_LIMITED_INFORMATION — himoyalangan jarayonlarda ham) yoki null</summary>
    private static string? ImagePath(int pid)
    {
        var h = OpenProcess(ProcessQueryLimitedInformation, false, (uint)pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            Span<char> buffer = stackalloc char[1024];
            var size = (uint)buffer.Length;
            return QueryFullProcessImageName(h, 0, ref System.Runtime.InteropServices.MemoryMarshal.GetReference(buffer), ref size)
                ? new string(buffer[..(int)size])
                : null;
        }
        finally
        {
            CloseHandle(h);
        }
    }

    private const uint ProcessQueryLimitedInformation = 0x1000;
    private const int GwlExStyle = -20;
    private const long WsExTopmost = 0x8;

    [System.Runtime.InteropServices.LibraryImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static partial IntPtr GetWindowLongPtr(IntPtr hWnd, int index);
    private const int SwShowMinNoActive = 7;

    [System.Runtime.InteropServices.LibraryImport("kernel32.dll", SetLastError = true)]
    private static partial IntPtr OpenProcess(uint access, [System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)] bool inherit, uint pid);

    [System.Runtime.InteropServices.LibraryImport("kernel32.dll", EntryPoint = "QueryFullProcessImageNameW", SetLastError = true, StringMarshalling = System.Runtime.InteropServices.StringMarshalling.Utf16)]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool QueryFullProcessImageName(IntPtr process, uint flags, ref char name, ref uint size);

    [System.Runtime.InteropServices.LibraryImport("kernel32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool CloseHandle(IntPtr handle);

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool IsWindow(IntPtr hWnd);

    private const int SwRestore = 9;

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    private static partial IntPtr GetForegroundWindow();

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    private static partial uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool IsIconic(IntPtr hWnd);

    /// <summary>O'yin oynasi ochilishini kutib, uni foreground + fokusga keltiradi (fonda, ~10 s).</summary>
    private static void BringGameToFront(Process p)
    {
        Task.Run(() =>
        {
            try
            {
                for (var i = 0; i < 40; i++)
                {
                    if (p.HasExited) return;
                    p.Refresh();
                    var h = p.MainWindowHandle;
                    if (h != IntPtr.Zero)
                    {
                        // Faqat fokus/foreground — o'yin oynasi o'lchamiga tegmaymiz (restore/maximize yo'q)
                        AllowSetForegroundWindow(-1); // ASFW_ANY — foreground almashishga ruxsat
                        SetForegroundWindow(h);
                        return;
                    }
                    Thread.Sleep(250);
                }
            }
            catch (Exception)
            {
                // o'yin fokusni o'zi olgan bo'lishi mumkin — e'tiborsiz
            }
            finally
            {
                p.Dispose();
            }
        });
    }

    private void OnExplorer(object sender, RoutedEventArgs e)
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo("explorer.exe") { UseShellExecute = true });
        }
        catch (Exception)
        {
            // texnik rejim — xatoni admin o'zi ko'radi
        }
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = true;
        base.OnClosing(e);
    }

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool SetForegroundWindow(IntPtr hWnd);

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool AllowSetForegroundWindow(int dwProcessId);
}
