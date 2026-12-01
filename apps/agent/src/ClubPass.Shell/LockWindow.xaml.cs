using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media.Imaging;
using ClubPass.Core.State;
using QRCoder;

namespace ClubPass.Shell;

/// <summary>To'liq ekranli qulf: QR, PC ma'lumoti, aloqa holati. Yopib bo'lmaydi.</summary>
public partial class LockWindow : Window
{
    private string? _qrUrl;

    public LockWindow()
    {
        InitializeComponent();
        ScanText.Text = Texts.Get("lock.scan");
        ScanHint.Text = Texts.Get("lock.scanHint");
        MaintenanceTitle.Text = Texts.Get("lock.maintenance.title");
        MaintenanceText.Text = Texts.Get("lock.maintenance.text");
        CoverAllScreens();
        SystemEvents_DisplaySettingsChanged();
        // Administrator uchun yashirin: Ctrl+Shift+F12 → PIN
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Key.F12 && Keyboard.Modifiers == (ModifierKeys.Control | ModifierKeys.Shift))
            {
                TechModeRequested?.Invoke();
                e.Handled = true;
            }
        };
    }

    public event Action? TechModeRequested;

    public void Render(ShellView v, bool serviceConnected)
    {
        ClubText.Text = v.ClubName ?? "ClubPass";
        PcText.Text = v.PcNumber is { } n ? Texts.Get("lock.pc", n) : "";
        ZoneText.Text = v.ZoneName ?? "";

        var maintenance = v.Mode == ShellMode.Maintenance;
        MaintenancePanel.Visibility = maintenance ? Visibility.Visible : Visibility.Collapsed;
        QrPanel.Visibility = maintenance ? Visibility.Collapsed : Visibility.Visible;

        var showQr = serviceConnected && v.Connected && v.Mode == ShellMode.Locked && v.QrUrl is not null;
        if (showQr && v.QrUrl != _qrUrl)
        {
            QrImage.Source = RenderQr(v.QrUrl!);
            _qrUrl = v.QrUrl;
        }
        QrImage.Visibility = showQr ? Visibility.Visible : Visibility.Hidden;
        QrPlaceholder.Text = showQr ? "" : Texts.Get("lock.noQr");

        var ended = v.LastEndReason is { } r ? Texts.Maybe("lock.ended." + r) : null;
        EndedText.Text = ended ?? "";
        EndedText.Visibility = ended is null ? Visibility.Collapsed : Visibility.Visible;

        StatusText.Text = !serviceConnected
            ? Texts.Get("lock.noService")
            : v.Mode == ShellMode.Connecting
                ? Texts.Get("lock.connecting")
                : v.Connected ? "" : Texts.Get("lock.offline");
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
    private void SystemEvents_DisplaySettingsChanged()
    {
        Body.Width = SystemParameters.PrimaryScreenWidth;
        Body.Height = SystemParameters.PrimaryScreenHeight;
        Canvas.SetLeft(Body, -SystemParameters.VirtualScreenLeft);
        Canvas.SetTop(Body, -SystemParameters.VirtualScreenTop);
    }

    protected override void OnDpiChanged(System.Windows.DpiScale oldDpi, System.Windows.DpiScale newDpi)
    {
        base.OnDpiChanged(oldDpi, newDpi);
        CoverAllScreens();
        SystemEvents_DisplaySettingsChanged();
    }

    private static BitmapImage RenderQr(string url)
    {
        using var generator = new QRCodeGenerator();
        using var data = generator.CreateQrCode(url, QRCodeGenerator.ECCLevel.M);
        var png = new PngByteQRCode(data).GetGraphic(12);
        var image = new BitmapImage();
        using var stream = new MemoryStream(png);
        image.BeginInit();
        image.CacheOption = BitmapCacheOption.OnLoad;
        image.StreamSource = stream;
        image.EndInit();
        image.Freeze();
        return image;
    }

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetForegroundWindow(IntPtr hWnd);
}
