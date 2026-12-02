using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// To'liq ekranli qulf (Neon): QR (yoki ilovani yuklab olish QR'i), PC ma'lumoti, til/soat/internet,
/// aloqa holati. Yopib bo'lmaydi.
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
        Texts.Changed += () => Render(_view, _serviceConnected);
    }

    public event Action? TechModeRequested;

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
        ConnIcon.Text = online ? "" : "";
        ConnText.Text = !serviceConnected
            ? Texts.Get("lock.noService")
            : v.Mode == ShellMode.Connecting
                ? Texts.Get("lock.connecting")
                : v.Connected ? Texts.Get("lock.online") : Texts.Get("lock.offline");

        MaintenanceTitle.Text = Texts.Get("lock.maintenance.title");
        MaintenanceText.Text = Texts.Get("lock.maintenance.text");
        var maintenance = v.Mode == ShellMode.Maintenance;
        var enrolling = v.Mode == ShellMode.Enrolling;
        MaintenancePanel.Visibility = maintenance ? Visibility.Visible : Visibility.Collapsed;
        EnrollPanel.Visibility = enrolling ? Visibility.Visible : Visibility.Collapsed;
        QrPanel.Visibility = maintenance || enrolling ? Visibility.Collapsed : Visibility.Visible;
        if (enrolling) RenderEnrollment(v.Enrollment ?? new EnrollView());

        // Ilovani yuklab olish QR'i server manzili bo'lsa ishlaydi (/app/download — telefon turiga qarab do'kon)
        var downloadUrl = v.ServerUrl is { } s ? s.TrimEnd('/') + "/app/download" : null;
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
        DownloadIcon.Text = _download ? "" : "";
        DownloadText.Text = Texts.Get(_download ? "lock.backToQr" : "lock.download");
        var buttonBrush = (Brush)FindResource(_download ? "Accent" : "Pink");
        DownloadButton.BorderBrush = buttonBrush;
        DownloadButton.Foreground = buttonBrush;

        var ended = !_download && v.LastEndReason is { } r ? Texts.Maybe("lock.ended." + r) : null;
        EndedText.Text = ended ?? "";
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
        EnrollIcon.Text = icon;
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
