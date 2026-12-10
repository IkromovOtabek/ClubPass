using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace ClubPass.Shell;

/// <summary>
/// Sessiya holatidagi pastki panel (Neon, Windows taskbar'i kabi): chapda "Pusk" (o'yinlar
/// ro'yxatini ochadi/yopadi), markazda ochilgan oyna/o'yinlar (bosilganda o'sha oynaga o'tadi),
/// o'ngda soat. Fokus o'g'irlamaydi (WS_EX_NOACTIVATE), doim ustda. Faqat sessiyada ko'rinadi.
/// </summary>
internal sealed class TaskbarWindow : Window
{
    private const int BarHeight = 48;
    private readonly StackPanel _tasks;
    private readonly TextBlock _clock;
    private readonly Button _start;
    private readonly DispatcherTimer _timer;

    public TaskbarWindow()
    {
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        Topmost = true;
        ShowActivated = false;
        AllowsTransparency = true;
        Background = Brushes.Transparent;

        _start = new Button
        {
            Style = (Style)FindResource("ChipButton"),
            Padding = new Thickness(16, 6, 16, 6),
            Margin = new Thickness(0, 0, 10, 0),
            FontWeight = FontWeights.Bold,
            VerticalAlignment = VerticalAlignment.Center,
            Background = (Brush)FindResource("AccentSoft"),
            BorderBrush = (Brush)FindResource("Accent"),
            Foreground = (Brush)FindResource("Accent"),
        };
        _start.Click += (_, _) => StartClicked?.Invoke();

        _tasks = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };

        _clock = new TextBlock
        {
            FontSize = 14,
            FontWeight = FontWeights.Bold,
            Foreground = (Brush)FindResource("Text"),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(12, 0, 6, 0),
        };

        var scroll = new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Content = _tasks,
        };

        var dock = new DockPanel { Margin = new Thickness(10, 0, 12, 0), LastChildFill = true };
        DockPanel.SetDock(_start, Dock.Left);
        DockPanel.SetDock(_clock, Dock.Right);
        dock.Children.Add(_start);
        dock.Children.Add(_clock);
        dock.Children.Add(scroll);

        Content = new Border
        {
            Background = (Brush)FindResource("Panel"),
            BorderBrush = new SolidColorBrush(Color.FromArgb(0x59, 0x22, 0xD3, 0xEE)),
            BorderThickness = new Thickness(0, 1.5, 0, 0),
            Child = dock,
        };

        ApplyTexts();
        Texts.Changed += ApplyTexts;

        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _timer.Tick += (_, _) => Refresh();
    }

    public event Action? StartClicked;

    private void ApplyTexts() => _start.Content = "☰  " + Texts.Get("taskbar.start");

    public void PlaceBar()
    {
        var a = SystemParameters.WorkArea;
        Width = a.Width;
        Height = BarHeight;
        Left = a.Left;
        Top = a.Bottom - BarHeight;
    }

    /// <summary>Panelni ko'rsatadi va yangilashni yoqadi (sessiya holati)</summary>
    public void Activate(bool on)
    {
        if (on)
        {
            if (!IsVisible) Show();
            PlaceBar();
            if (!_timer.IsEnabled) { _timer.Start(); Refresh(); }
        }
        else
        {
            if (_timer.IsEnabled) _timer.Stop();
            if (IsVisible) Hide();
        }
    }

    private void Refresh()
    {
        _clock.Text = DateTime.Now.ToString("HH:mm", CultureInfo.InvariantCulture);

        var windows = WindowSwitcher.List();
        var active = GetForegroundWindow();
        _tasks.Children.Clear();
        foreach (var w in windows) _tasks.Children.Add(TaskButton(w, w.Handle == active));
    }

    private Button TaskButton(WindowSwitcher.OpenWindow w, bool active)
    {
        var content = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
        if (w.Icon is not null)
        {
            content.Children.Add(new Image
            {
                Source = w.Icon,
                Width = 18,
                Height = 18,
                Margin = new Thickness(0, 0, 8, 0),
                VerticalAlignment = VerticalAlignment.Center,
            });
        }
        content.Children.Add(new TextBlock
        {
            Text = w.Title,
            MaxWidth = 170,
            TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center,
        });

        var b = new Button
        {
            Style = (Style)FindResource("ChipButton"),
            Content = content,
            Padding = new Thickness(10, 6, 12, 6),
            Margin = new Thickness(0, 0, 6, 0),
            Background = active ? (Brush)FindResource("AccentSoft") : (Brush)FindResource("Glass"),
            BorderBrush = active ? (Brush)FindResource("Accent") : (Brush)FindResource("Line"),
            Foreground = (Brush)FindResource("Text"),
            ToolTip = w.Title,
        };
        b.Click += (_, _) => WindowSwitcher.Activate(w.Handle);
        return b;
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        // Fokus o'g'irlamasin va Alt+Tab'da ko'rinmasin
        var hwnd = new WindowInteropHelper(this).Handle;
        var ex = GetWindowLongPtr(hwnd, GwlExStyle).ToInt64();
        SetWindowLongPtr(hwnd, GwlExStyle, new IntPtr(ex | WsExNoActivate | WsExToolWindow));
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = true;
        base.OnClosing(e);
    }

    private const int GwlExStyle = -20;
    private const long WsExToolWindow = 0x00000080;
    private const long WsExNoActivate = 0x08000000;

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    private static extern IntPtr SetWindowLongPtr(IntPtr hwnd, int nIndex, IntPtr dwNewLong);
}
