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
    private static readonly Color Cyan = Color.FromRgb(0x22, 0xD3, 0xEE);
    private static readonly Color Pink = Color.FromRgb(0xD9, 0x46, 0xEF);
    /// <summary>O'yin kartasi chekkasi (hover'da kartaning rangiga o'tadi)</summary>
    private static readonly Color TileBorder = Color.FromArgb(0x47, 0xFF, 0xFF, 0xFF);

    private IReadOnlyList<CatalogGame> _games = [];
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
        UpdateClock();
        var clock = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(10) };
        clock.Tick += (_, _) => UpdateClock();
        clock.Start();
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
        TitleText.Text = Texts.Get("launcher.title");
        EmptyText.Text = Texts.Get("launcher.empty");
        ExplorerButton.Content = Texts.Get("launcher.explorer");
        TechBar.Visibility = v.Mode == ShellMode.TechMode ? Visibility.Visible : Visibility.Collapsed;
    }

    public void SetCatalog(CatalogPayload catalog)
    {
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
        var groups = Groups();
        if (_filter is not null && groups.All(g => g.Key != _filter)) _filter = null;

        Filters.Children.Clear();
        Filters.Visibility = groups.Count > 1 ? Visibility.Visible : Visibility.Collapsed;
        if (groups.Count > 1)
        {
            Filters.Children.Add(FilterChip(null, Texts.Get("launcher.all")));
            foreach (var (key, _) in groups) Filters.Children.Add(FilterChip(key, GroupName(key)));
        }

        Sections.Children.Clear();
        var index = 0;
        foreach (var (key, games) in groups)
        {
            if (_filter is not null && key != _filter) continue;
            if (groups.Count > 1) Sections.Children.Add(SectionHeader(GroupName(key), games.Count));
            var wrap = new WrapPanel { Margin = new Thickness(0, 0, 0, 12) };
            foreach (var game in games) wrap.Children.Add(Tile(game, index++ % 2 == 1));
            Sections.Children.Add(wrap);
        }
        EmptyText.Visibility = _games.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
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
        if (active) b.Effect = new DropShadowEffect { Color = Cyan, BlurRadius = 16, ShadowDepth = 0, Opacity = 0.7 };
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
            Background = new LinearGradientBrush(Color.FromArgb(0x66, 0x22, 0xD3, 0xEE), Colors.Transparent, 0),
        });
        return dock;
    }

    /// <summary>
    /// Karta rasmi: tik rasm kartani to'liq qoplaydi; nisbati juda farq qilsa (gorizontal banner,
    /// kvadrat logo) — rasm butunligicha ko'rinadi, atrofi o'sha rasmning xira nusxasi bilan to'ladi.
    /// Rasm bo'lsa gamepad belgisi chizilmaydi.
    /// </summary>
    private static void AddCover(Grid content, UIElement placeholder, BitmapImage bmp)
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
            // Karta 210×262 (0.8); 2:3 muqova (0.67) ham qoplanadi
            if (ratio is >= 0.55 and <= 1.0) return;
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
                AddCover(content, placeholder, new BitmapImage(iconUri));
            }
            catch (Exception)
            {
                // ikonka yuklanmasa — belgi qoladi
            }
        }
        content.Children.Add(new Border
        {
            VerticalAlignment = VerticalAlignment.Bottom,
            Padding = new Thickness(16, 40, 16, 14),
            Background = new LinearGradientBrush(Colors.Transparent, Color.FromArgb(0xCC, 0, 0, 0), 90),
            Child = new TextBlock
            {
                Text = game.Name,
                FontSize = 18,
                FontWeight = FontWeights.Bold,
                TextWrapping = TextWrapping.Wrap,
            },
        });

        var open = new Button
        {
            Style = (Style)FindResource("ActionButton"),
            Background = new SolidColorBrush(color),
            Foreground = Brushes.Black,
            Padding = new Thickness(24, 12, 24, 12),
            FontSize = 17,
            FontWeight = FontWeights.Bold,
            Effect = new DropShadowEffect { Color = color, BlurRadius = 24, ShadowDepth = 0, Opacity = 0.85 },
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
        var clip = new RectangleGeometry { RadiusX = 13, RadiusY = 13 };
        content.Clip = clip;
        content.SizeChanged += (_, e) => clip.Rect = new Rect(e.NewSize);
        var tile = new Border
        {
            Width = 210,
            Height = 262,
            Margin = new Thickness(0, 0, 22, 22),
            CornerRadius = new CornerRadius(14),
            BorderThickness = new Thickness(1),
            BorderBrush = border,
            Background = new SolidColorBrush(Color.FromArgb(0x0A, 0xFF, 0xFF, 0xFF)),
            SnapsToDevicePixels = true,
            UseLayoutRounding = true,
            Child = content,
            Cursor = System.Windows.Input.Cursors.Hand,
            ToolTip = game.Name,
        };
        tile.MouseEnter += (_, _) =>
        {
            overlay.Visibility = Visibility.Visible;
            border.Color = color;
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
                    var path = p.MainModule?.FileName;
                    if (path is not null && !string.Equals(Path.GetFullPath(path), Path.GetFullPath(exePath), StringComparison.OrdinalIgnoreCase))
                        continue;
                    AllowSetForegroundWindow(-1);
                    if (IsIconic(h)) ShowWindow(h, SwRestore);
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

    /// <summary>
    /// Win+D: old plandagi begona oynani (o'yin) yig'adi va mijoz ekranini ko'rsatadi.
    /// O'yin yopilmaydi — kartasini bosganda unga qaytiladi.
    /// </summary>
    public void ShowDesktop()
    {
        if (!IsVisible) return;
        var fg = GetForegroundWindow();
        if (fg != IntPtr.Zero)
        {
            _ = GetWindowThreadProcessId(fg, out var pid);
            if (pid != (uint)Environment.ProcessId) ShowWindow(fg, SwMinimize);
        }
        Activate();
    }

    private const int SwRestore = 9, SwMinimize = 6;

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    private static partial IntPtr GetForegroundWindow();

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    private static partial uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static partial bool ShowWindow(IntPtr hWnd, int nCmdShow);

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
