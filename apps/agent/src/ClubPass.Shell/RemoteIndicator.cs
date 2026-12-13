using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;

namespace ClubPass.Shell;

/// <summary>
/// Ekran tepasidagi doimiy belgi: admin jonli ko'rayotgan yoki boshqarayotganda mijoz biladi.
/// Bosib bo'lmaydi (sichqoncha o'tib ketadi), fokus olmaydi, qulf oynasidan ham ustda.
/// </summary>
internal sealed partial class RemoteIndicator : Window
{
    private const int GwlExStyle = -20;
    private const int WsExTransparent = 0x20;
    private const int WsExToolWindow = 0x80;
    private const int WsExNoActivate = 0x08000000;

    private readonly TextBlock _text = new()
    {
        Foreground = Brushes.White,
        FontSize = 15,
        FontWeight = FontWeights.SemiBold,
        Margin = new Thickness(14, 6, 14, 6),
    };

    public RemoteIndicator()
    {
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        Topmost = true;
        ShowInTaskbar = false;
        ShowActivated = false;
        Focusable = false;
        IsHitTestVisible = false;
        ResizeMode = ResizeMode.NoResize;
        SizeToContent = SizeToContent.WidthAndHeight;
        Content = new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(0xE6, 0xDC, 0x26, 0x26)),
            CornerRadius = new CornerRadius(0, 0, 10, 10),
            Child = _text,
        };
        SizeChanged += (_, _) => Place();
    }

    public void Set(bool active, bool control)
    {
        if (!active)
        {
            Hide();
            return;
        }
        _text.Text = "● " + Texts.Get(control ? "remote.control" : "remote.view");
        if (!IsVisible) Show();
        Place();
        BringToFront();
    }

    public void BringToFront()
    {
        if (!IsVisible) return;
        Topmost = false;
        Topmost = true;
    }

    private void Place()
    {
        Left = SystemParameters.PrimaryScreenWidth / 2 - ActualWidth / 2;
        Top = 0;
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        var hwnd = new WindowInteropHelper(this).Handle;
        var style = GetWindowLongPtr(hwnd, GwlExStyle);
        SetWindowLongPtr(hwnd, GwlExStyle, style | WsExTransparent | WsExToolWindow | WsExNoActivate);
    }

    [LibraryImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static partial nint GetWindowLongPtr(nint hWnd, int nIndex);

    [LibraryImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    private static partial nint SetWindowLongPtr(nint hWnd, int nIndex, nint dwNewLong);
}
