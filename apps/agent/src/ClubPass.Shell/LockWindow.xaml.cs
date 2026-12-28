using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using ClubPass.Core.Ipc;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// To'liq ekranli qulf (Neon): QR (yoki ilovani yuklab olish QR'i), kassir kodi bilan kirish,
/// klub yangiliklari, PC ma'lumoti, til/soat/internet, aloqa holati. Yopib bo'lmaydi.
/// </summary>
public partial class LockWindow : Window
{
    private string? _qrUrl;
    private string? _enrollCode;
    private string? _background;
    private string? _serverUrl;
    private bool _download;
    private ShellView _view = new();
    private bool _serviceConnected;

    /// <summary>"Kod bilan kirish" ekrani ochiq</summary>
    private bool _codeMode;
    private bool _autoCode;

    /// <summary>Kod serverga yuborildi, javob kutilmoqda</summary>
    private bool _codeBusy;

    private bool _normalizing;
    private IReadOnlyList<CatalogNews> _news = [];
    private CatalogPayload _catalog = CatalogPayload.Empty;
    private string? _bannerServerUrl;

    public LockWindow()
    {
        InitializeComponent();
        HudHost.Content = new HudBar();
        CoverAllScreens();
        PlaceBody();
        // Administrator uchun yashirin: Ctrl+Shift+F12 → PIN
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Key.F12 && Keyboard.Modifiers == (ModifierKeys.Control | ModifierKeys.Shift))
            {
                TechModeRequested?.Invoke();
                e.Handled = true;
            }
        };
        Texts.Changed += () =>
        {
            BuildBanners();
            Render(_view, _serviceConnected);
        };
        Themes.Changed += BuildBanners;
    }

    public event Action? TechModeRequested;

    /// <summary>6 xonali kod kiritildi (tekshirilgan)</summary>
    public event Action<string>? CodeLoginRequested;

    /// <summary>Katalogdagi yangiliklar (3 tagacha karta)</summary>
    public void SetCatalog(CatalogPayload catalog)
    {
        _news = catalog.News?.Take(3).ToList() ?? [];
        _catalog = catalog;
        BuildNews();
        BuildBanners();
        Render(_view, _serviceConnected);
    }

    /// <summary>Xizmat javobi: muvaffaqiyatda sessiya ochilishi kutiladi, aks holda xato ko'rsatiladi</summary>
    public void ShowCodeResult(CodeLoginResultData r)
    {
        _codeBusy = false;
        if (r.Outcome == CodeLoginOutcome.Ok)
        {
            // Server `session.start` yuboradi — qulf o'zi yopiladi
            SetCodeMessage(Texts.Get("lock.codeChecking"), "Muted");
            CodeSubmit.IsEnabled = false;
            return;
        }
        var text = r.Outcome == CodeLoginOutcome.Rejected && !string.IsNullOrWhiteSpace(r.Error)
            ? r.Error!
            : Texts.Get("code." + r.Outcome);
        SetCodeMessage(text, "Danger");
        CodeBox.Text = "";
        UpdateCodeSubmit();
        CodeBox.Focus();
    }

    public void Render(ShellView v, bool serviceConnected)
    {
        _view = v;
        _serviceConnected = serviceConnected;
        HudBar.Net.Start(v.ServerUrl);
        if (v.Background != _background || v.ServerUrl != _serverUrl)
        {
            _background = v.Background;
            _serverUrl = v.ServerUrl;
            Body.Background = Backgrounds.Create(v.Background, v.ServerUrl);
        }

        ClubText.Text = (v.ClubName ?? "ClubPass").ToUpperInvariant();
        PcText.Text = v.PcNumber is { } n ? Texts.Get("lock.pc", n) : "";
        ZoneText.Text = v.ZoneName ?? "";
        ZoneBadge.Visibility = string.IsNullOrEmpty(v.ZoneName) ? Visibility.Collapsed : Visibility.Visible;

        var online = serviceConnected && v.Connected;
        var connBrush = (Brush)FindResource(online ? "Success" : "Warn");
        ConnBadge.BorderBrush = connBrush;
        ConnIcon.Foreground = connBrush;
        ConnText.Foreground = connBrush;
        ConnIcon.Glyph = online ? "" : "";
        ConnText.Text = !serviceConnected
            ? Texts.Get("lock.noService")
            : v.Mode == ShellMode.Connecting
                ? Texts.Get("lock.connecting")
                : v.Connected ? Texts.Get("lock.online") : Texts.Get("lock.offline");

        // Pauza texnik xizmat panelida, o'z matni bilan (QR va kod yo'q — PC band)
        var paused = v.Mode == ShellMode.Paused;
        MaintenanceTitle.Text = Texts.Get(paused ? "lock.paused.title" : "lock.maintenance.title");
        MaintenanceText.Text = Texts.Get(paused ? "lock.paused.text" : "lock.maintenance.text");
        var maintenance = v.Mode == ShellMode.Maintenance || paused;
        var enrolling = v.Mode == ShellMode.Enrolling;
        MaintenancePanel.Visibility = maintenance ? Visibility.Visible : Visibility.Collapsed;
        EnrollPanel.Visibility = enrolling ? Visibility.Visible : Visibility.Collapsed;
        // Kod faqat oddiy qulfda (QR holati) qabul qilinadi
        var codeAllowed = serviceConnected && v.Connected && v.Mode == ShellMode.Locked;
        // Internetsiz klub: QR yo'q bo'lsa kod oynasi o'zi ochiladi (glavniyda internet borida QR keladi)
        var autoCode = v.Offline && v.QrUrl is null;
        // Kod terilayotganda QR kelib qolsa — yozilgani yo'qolmasin
        if (_autoCode && !autoCode && CodeBox.Text.Length > 0) _codeMode = true;
        _autoCode = autoCode;
        if (!codeAllowed && (_codeMode || autoCode)) CloseCode();
        var showCode = autoCode ? !maintenance && !enrolling : _codeMode;
        var codeShown = showCode && CodePanel.Visibility != Visibility.Visible;
        QrPanel.Visibility = maintenance || enrolling || showCode ? Visibility.Collapsed : Visibility.Visible;
        CodePanel.Visibility = showCode ? Visibility.Visible : Visibility.Collapsed;
        CodeBox.IsEnabled = codeAllowed;
        CodeBack.Visibility = autoCode ? Visibility.Collapsed : Visibility.Visible;
        if (autoCode && codeShown) Dispatcher.BeginInvoke(() => CodeBox.Focus());
        CodeButton.Visibility = codeAllowed && !_download ? Visibility.Visible : Visibility.Collapsed;
        CodeButtonText.Text = Texts.Get("lock.codeLogin");
        CodeTitle.Text = Texts.Get("lock.codeTitle");
        CodeHint.Text = Texts.Get("lock.codeHint");
        CodeSubmit.Content = Texts.Get("lock.codeSubmit");
        CodeBackText.Text = Texts.Get("lock.codeBack");
        NewsTitle.Text = Texts.Get("lock.news");
        var showNews = _news.Count > 0 && !maintenance && !enrolling;
        NewsPanel.Visibility = showNews ? Visibility.Visible : Visibility.Collapsed;
        // Asset rasmlar server manzili bilan ochiladi — manzil keyin kelsa karusel qayta quriladi
        if (v.ServerUrl != _bannerServerUrl) BuildBanners();
        var showBanners = BannerHost.Content is not null && !maintenance && !enrolling;
        BannerHost.Visibility = showBanners ? Visibility.Visible : Visibility.Collapsed;
        // Yangiliklar/bannerlar bo'lsa QR kichrayadi — 1080p ekranga sig'sin
        QrBox.Width = QrBox.Height = showNews && showBanners ? 200 : showNews || showBanners ? 260 : 300;
        if (enrolling) RenderEnrollment(v.Enrollment ?? new EnrollView());

        // Ilovani yuklab olish QR'i server manzili bo'lsa ishlaydi (/app/download — telefon turiga qarab do'kon);
        // glavniy manzili telefonda ochilmaydi
        var downloadUrl = v.ServerUrl is { } s && !v.Offline ? s.TrimEnd('/') + "/app/download" : null;
        if (downloadUrl is null) _download = false;
        DownloadButton.Visibility = downloadUrl is null ? Visibility.Collapsed : Visibility.Visible;

        var showQr = _download
            ? downloadUrl is not null
            : serviceConnected && v.Connected && v.Mode == ShellMode.Locked && v.QrUrl is not null;
        var url = _download ? downloadUrl : v.QrUrl;
        if (showQr && url != _qrUrl)
        {
            QrImage.Source = QrImages.Render(url!);
            _qrUrl = url;
        }
        QrImage.Visibility = showQr ? Visibility.Visible : Visibility.Hidden;
        QrPlaceholder.Text = showQr ? "" : Texts.Get("lock.noQr");

        QrFrame.Background = (Brush)FindResource(_download ? "DownloadFrame" : "NeonFrame");
        QrFrame.Effect = (System.Windows.Media.Effects.Effect)FindResource(_download ? "PinkGlow" : "CyanGlow");
        ScanText.Text = Texts.Get(_download ? "lock.downloadScan" : "lock.scan");
        ScanHint.Text = Texts.Get(_download ? "lock.downloadHint" : "lock.scanHint");
        DownloadIcon.Glyph = _download ? "" : "";
        DownloadText.Text = Texts.Get(_download ? "lock.backToQr" : "lock.download");
        var buttonBrush = (Brush)FindResource(_download ? "Accent" : "Pink");
        DownloadButton.BorderBrush = buttonBrush;
        DownloadButton.Foreground = buttonBrush;

        var ended = !_download && v.LastEndReason is { } r ? Texts.Maybe("lock.ended." + r) : null;
        EndedText.Text = ended ?? "";
        if (autoCode && ended is not null) CodeHint.Text = ended + "\n" + CodeHint.Text;
        EndedBadge.Visibility = ended is null ? Visibility.Collapsed : Visibility.Visible;

        StatusText.Text = "";
    }

    /// <summary>Ulanish kutilmoqda: UNCLAIMED — kod va QR; PENDING — tasdiq kutish; REJECTED — rad etildi</summary>
    private void RenderEnrollment(EnrollView e)
    {
        var unclaimed = e.Status == EnrollmentStatus.Unclaimed && !string.IsNullOrEmpty(e.ClaimCode);
        var (icon, iconBrush, title, subtitle) = e.Status switch
        {
            EnrollmentStatus.Unclaimed => ("\uE8AF", "Accent", Texts.Get("enroll.unclaimed.title"), Texts.Get("enroll.unclaimed.text")),
            EnrollmentStatus.Pending => ("\uE916", "Accent", Texts.Get("enroll.pending.title"),
                e.ClubName is { } club ? Texts.Get("enroll.pending.club", club) : Texts.Get("enroll.pending.text")),
            EnrollmentStatus.Rejected => ("\uE711", "Danger", Texts.Get("enroll.rejected.title"), Texts.Get("enroll.rejected.text")),
            EnrollmentStatus.Approved => ("\uE73E", "Success", Texts.Get("enroll.approved.title"), Texts.Get("lock.connecting")),
            _ => ("\uE895", "Accent", Texts.Get("enroll.unclaimed.title"), Texts.Get("enroll.waiting")),
        };
        EnrollIcon.Glyph = icon;
        EnrollIcon.Foreground = (Brush)FindResource(iconBrush);
        EnrollTitle.Text = title;
        EnrollTitle.Foreground = (Brush)FindResource(e.Status == EnrollmentStatus.Rejected ? "Danger" : "Text");
        EnrollSubtitle.Text = subtitle;

        EnrollCodeBlock.Visibility = unclaimed ? Visibility.Visible : Visibility.Collapsed;
        EnrollHint.Visibility = unclaimed ? Visibility.Visible : Visibility.Collapsed;
        if (unclaimed)
        {
            var code = e.ClaimCode!;
            if (code != _enrollCode)
            {
                EnrollQr.Source = QrImages.Render(code);
                _enrollCode = code;
            }
            // "ABCD2345" → "ABCD 2345" (o'qish oson)
            EnrollCode.Text = code.Length == 8 ? code[..4] + " " + code[4..] : code;
            EnrollExpires.Text = e.ClaimExpiresAt is { } exp
                ? Texts.Get("enroll.expires", exp.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture))
                : "";
            EnrollHint.Text = Texts.Get("enroll.hint");
        }

        EnrollHost.Text = e.Hostname is { } host ? Texts.Get("enroll.host", host) : "";
        var net = string.Join("  ·  ", new[] { e.MacAddress is { } mac ? "MAC " + mac : null, e.LocalIp is { } ip ? "IP " + ip : null }
            .Where(x => x is not null));
        EnrollNet.Text = net;
    }

    // ---------- Kod bilan kirish ----------

    private void OnShowCode(object sender, RoutedEventArgs e)
    {
        _codeMode = true;
        _codeBusy = false;
        CodeBox.Text = "";
        SetCodeMessage("", "Muted");
        Render(_view, _serviceConnected);
        UpdateCodeSubmit();
        Dispatcher.BeginInvoke(() => CodeBox.Focus());
    }

    private void OnCodeBack(object sender, RoutedEventArgs e)
    {
        if (_autoCode)
        {
            CodeBox.Text = "";
            return;
        }
        CloseCode();
        Render(_view, _serviceConnected);
    }

    private void CloseCode()
    {
        _codeMode = false;
        _codeBusy = false;
        CodeBox.Text = "";
        SetCodeMessage("", "Muted");
    }

    /// <summary>Faqat raqamlar, ko'pi bilan 6 ta (bo'shliq bilan joylashtirilgan kod ham to'g'rilanadi)</summary>
    private void OnCodeChanged(object sender, TextChangedEventArgs e)
    {
        if (_normalizing) return;
        var normalized = CodeLogin.Normalize(CodeBox.Text);
        if (normalized != CodeBox.Text)
        {
            _normalizing = true;
            CodeBox.Text = normalized;
            CodeBox.CaretIndex = normalized.Length;
            _normalizing = false;
        }
        if (!_codeBusy && normalized.Length > 0) SetCodeMessage("", "Muted");
        UpdateCodeSubmit();
    }

    private void OnCodeKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            SubmitCode();
            e.Handled = true;
        }
        else if (e.Key == Key.Escape)
        {
            OnCodeBack(sender, e);
            e.Handled = true;
        }
    }

    private void OnCodeSubmit(object sender, RoutedEventArgs e) => SubmitCode();

    private void SubmitCode()
    {
        var code = CodeBox.Text;
        if (_codeBusy || !CodeLogin.IsValid(code)) return;
        _codeBusy = true;
        SetCodeMessage(Texts.Get("lock.codeChecking"), "Muted");
        UpdateCodeSubmit();
        CodeLoginRequested?.Invoke(code);
    }

    private void UpdateCodeSubmit() => CodeSubmit.IsEnabled = !_codeBusy && CodeLogin.IsValid(CodeBox.Text);

    private void SetCodeMessage(string text, string brush)
    {
        CodeMessage.Text = text;
        CodeMessage.Foreground = (Brush)FindResource(brush);
        CodeMessage.Visibility = text.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
    }

    // ---------- Bannerlar ----------

    /// <summary>Qulf ekrani bannerlari karuseli (o'yin ochib bo'lmaydi — GAME tugmasiz)</summary>
    private void BuildBanners()
    {
        _bannerServerUrl = _view.ServerUrl;
        var banners = _catalog.LockBanners;
        BannerHost.Content = banners.Count == 0
            ? null
            : new BannerCarousel(banners, _catalog.BannerInterval, _view.ServerUrl, 190, onAction: null);
    }

    // ---------- Yangiliklar ----------

    private void BuildNews()
    {
        NewsGrid.Children.Clear();
        NewsGrid.Columns = Math.Max(1, _news.Count);
        foreach (var n in _news) NewsGrid.Children.Add(NewsCard(n));
    }

    private Border NewsCard(CatalogNews n)
    {
        var stack = new StackPanel();
        if (Uri.TryCreate(n.ImageUrl, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps)
        {
            try
            {
                var bitmap = new BitmapImage();
                bitmap.BeginInit();
                bitmap.UriSource = uri;
                bitmap.DecodePixelWidth = 720;
                bitmap.CacheOption = BitmapCacheOption.OnLoad;
                bitmap.EndInit();
                stack.Children.Add(new Border
                {
                    Height = 96,
                    CornerRadius = new CornerRadius(15, 15, 0, 0),
                    Background = new ImageBrush(bitmap) { Stretch = Stretch.UniformToFill },
                });
            }
            catch (Exception)
            {
                // rasm yuklanmasa — kartada faqat matn
            }
        }
        var text = new StackPanel { Margin = new Thickness(16, 12, 16, 14) };
        text.Children.Add(new TextBlock
        {
            Text = n.Title,
            FontSize = 18,
            FontWeight = FontWeights.Bold,
            TextTrimming = TextTrimming.CharacterEllipsis,
        });
        text.Children.Add(new TextBlock
        {
            Text = n.Body,
            FontSize = 14,
            Foreground = (Brush)FindResource("Muted"),
            TextWrapping = TextWrapping.Wrap,
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxHeight = 40, // 2 qator
            Margin = new Thickness(0, 4, 0, 0),
        });
        stack.Children.Add(text);
        return new Border
        {
            Width = 360,
            Margin = new Thickness(8, 0, 8, 0),
            CornerRadius = new CornerRadius(16),
            BorderThickness = new Thickness(1),
            BorderBrush = (Brush)FindResource("Line"),
            Background = new SolidColorBrush(Color.FromArgb(0xB3, 0x0B, 0x0E, 0x18)),
            VerticalAlignment = VerticalAlignment.Top,
            Child = stack,
        };
    }

    private void OnToggleDownload(object sender, RoutedEventArgs e)
    {
        _download = !_download;
        Render(_view, _serviceConnected);
    }

    public void BringToFront()
    {
        Topmost = false;
        Topmost = true;
        Activate();
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd != IntPtr.Zero) SetForegroundWindow(hwnd);
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        // Alt+F4 va boshqa yo'llar bilan yopilmaydi
        e.Cancel = true;
        base.OnClosing(e);
    }

    private void CoverAllScreens()
    {
        Left = SystemParameters.VirtualScreenLeft;
        Top = SystemParameters.VirtualScreenTop;
        Width = SystemParameters.VirtualScreenWidth;
        Height = SystemParameters.VirtualScreenHeight;
    }

    /// <summary>Mazmun asosiy monitor ustida joylashadi (virtual ekran manfiy koordinatadan boshlanishi mumkin)</summary>
    private void PlaceBody()
    {
        Body.Width = SystemParameters.PrimaryScreenWidth;
        Body.Height = SystemParameters.PrimaryScreenHeight;
        System.Windows.Controls.Canvas.SetLeft(Body, -SystemParameters.VirtualScreenLeft);
        System.Windows.Controls.Canvas.SetTop(Body, -SystemParameters.VirtualScreenTop);
    }

    protected override void OnDpiChanged(DpiScale oldDpi, DpiScale newDpi)
    {
        base.OnDpiChanged(oldDpi, newDpi);
        CoverAllScreens();
        PlaceBody();
    }

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetForegroundWindow(IntPtr hWnd);
}
