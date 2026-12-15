using System.ComponentModel;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using ClubPass.Core;
using ClubPass.Core.Ipc;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// O'ng tepadagi doimiy panel (Neon; ochiq rejimda yopilmaydi): sozlamalar qatori (ovoz, mikrofon,
/// sichqoncha, yorqinlik, klaviatura tili), joy/klub/zona, o'tgan va qolgan vaqt, summa
/// (hamyon / naqd: to'langan · ishlatildi · qolgan), bar buyurtmasi, mening buyurtmalarim,
/// administrator bilan suhbat (chaqiruv, o'qilmaganlar belgisi), "Chiqish".
/// </summary>
public partial class SessionWindow : Window
{
    private enum Tab
    {
        None,
        Order,
        Orders,
        Chat,
    }

    private enum SettingsSection
    {
        None,
        Sound,
        Mic,
        Mouse,
        Display,
        Keyboard,
    }

    private readonly Dictionary<string, int> _cart = [];
    private readonly Dictionary<string, CatalogMenuItem> _items = [];
    private CatalogPayload? _catalog;
    private ShellView _view = new();
    private string? _payMode;
    private IReadOnlyList<OrderView>? _renderedOrders;
    private bool _sending;
    private bool _collapsed;
    private bool _techHidden;
    /// <summary>X bosilgan: karta pastki chapdagi tugmaga (texnik rejimda Pusk paneliga) yopilgan</summary>
    private bool _closed;
    /// <summary>Mijoz sichqoncha bilan ko'chirgan joy (null — o'ng tepa burchak)</summary>
    private Point? _customPos;
    private bool? _lastTech;
    private string? _catalogServerUrl;
    private Tab _tab;
    private SettingsSection _section;
    private double _brightness = 100;
    private ChatView _chat = ChatView.Empty;
    private bool _chatSending;
    /// <summary>To'laekran o'yin old planda — panel bosishni o'tkazadi va joyidan ko'chmaydi</summary>
    private bool _gameMode;
    /// <summary>O'yin paytida joylashtirish so'ralgan — o'yindan chiqilganda bajariladi</summary>
    private bool _placePending;

    public SessionWindow()
    {
        InitializeComponent();
        SizeChanged += (_, _) => PlaceInCorner();
        // O'yin ustida ko'rinmas panel bosishni ushlab, o'yinni yig'ib yubormasin (GameOverlay)
        var gameWatch = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(300) };
        gameWatch.Tick += (_, _) => UpdateGameMode();
        gameWatch.Start();
        Microsoft.Win32.SystemEvents.DisplaySettingsChanged += (_, _) => Dispatcher.BeginInvoke(PlaceInCorner);
        // Texnik rejimda Pusk panelidagi tugma bosildi — panel eski joyida qaytadi
        StateChanged += (_, _) =>
        {
            if (WindowState == WindowState.Normal && _closed && ShowInTaskbar) SetClosed(false);
        };
        NoteBox.TextChanged += (_, _) => NoteHint.Visibility = NoteBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        ChatBox.TextChanged += (_, _) =>
        {
            ChatHint.Visibility = ChatBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
            UpdateChatControls();
        };
        Texts.Changed += () =>
        {
            ApplyTexts();
            if (_catalog is not null) SetCatalog(_catalog);
            _renderedOrders = null;
            Render(_view);
            RenderChat();
            BuildSettings();
        };
        ApplyTexts();
        BuildSettings();
        UpdateCart();
        RenderChat();
    }

    public event Action? EndRequested;
    public event Action? TechExitRequested;
    /// <summary>NVIDIA/AMD tugmasi — xizmat NoControlPanel siyosatini vaqtincha oladi</summary>
    public event Action? GpuPanelRequested;
    public event Action<OrderRequestData>? OrderRequested;

    /// <summary>Suhbat tabi ochildi (true) yoki yopildi (false) — xizmat tarixni yuklaydi / o'qilganlarni hisoblaydi</summary>
    public event Action<bool>? ChatOpenChanged;

    public event Action<ChatSendData>? ChatSendRequested;

    public bool IsChatOpen => _tab == Tab.Chat;

    private void ApplyTexts()
    {
        SeatLabel.Text = Texts.Get("session.seat");
        UsedLabel.Text = Texts.Get("panel.used");
        LeftLabel.Text = Texts.Get("panel.left");
        OrderTab.Content = Texts.Get("panel.order");
        OrdersTab.Content = Texts.Get("panel.myOrders");
        CartTotalLabel.Text = Texts.Get("order.total");
        PayWallet.Content = Texts.Get("order.payWallet");
        PayCash.Content = Texts.Get("order.payCash");
        SubmitButton.Content = Texts.Get("order.submit");
        NoteHint.Text = Texts.Get("order.note");
        OrdersEmpty.Text = Texts.Get("order.none");
        CallText.Text = Texts.Get("chat.call");
        ChatHint.Text = Texts.Get("chat.placeholder");
        ChatEmpty.Text = Texts.Get("chat.empty");
        ChatSendButton.ToolTip = Texts.Get("chat.send");
        CollapseButton.Content = Ico.Bound(_collapsed ? "" : "", 13, CollapseButton);
        CollapseButton.ToolTip = Texts.Get(_collapsed ? "panel.expand" : "panel.collapse");
        HideButton.Content = Ico.Bound("\uE76C", 13, HideButton);
        HideButton.ToolTip = Texts.Get("panel.hide");
        CloseButton.Content = Ico.Bound("\uE711", 13, CloseButton);
        CloseButton.ToolTip = Texts.Get("panel.close");
        ShowButton.Content = Ico.Bound("\uE76B", 18, ShowButton);
        ShowButton.ToolTip = Texts.Get("panel.show");
        DockButton.ToolTip = Texts.Get("panel.reopen");
        DragHandle.ToolTip = Texts.Get("panel.drag");
    }

    public void Render(ShellView v)
    {
        // Sessiya tugadi yoki yangisi boshlandi — savat va tablar tozalanadi
        if (v.SessionId != _view.SessionId)
        {
            _cart.Clear();
            SetCart();
            UpdateCart();
            SetTab(Tab.None);
            ChatBox.Text = "";
            SetChatMessage("", "Muted");
            // Yangi mijoz panelni ko'rinadigan holatda, o'z joyida oladi
            _customPos = null;
            if (_techHidden || _closed)
            {
                _techHidden = false;
                _closed = false;
                ApplyVisibility();
            }
            else PlaceInCorner();
        }
        _view = v;
        // Server manzili endi ma'lum bo'ldi (yoki o'zgardi) — menyu rasmlarini qayta yechish uchun katalogni qayta chizamiz
        if (_catalog is not null && v.ServerUrl != _catalogServerUrl)
        {
            _catalogServerUrl = v.ServerUrl;
            SetCatalog(_catalog);
        }
        var inSession = v.Mode == ShellMode.InSession;
        var cash = v.PayMode == PayMode.Cash;

        SeatText.Text = v.PcNumber?.ToString(CultureInfo.InvariantCulture) ?? "—";
        ClubText.Text = v.ClubName ?? "ClubPass";
        ZoneText.Text = v.ZoneName ?? "";
        ZoneBadge.Visibility = string.IsNullOrEmpty(v.ZoneName) ? Visibility.Collapsed : Visibility.Visible;

        var (modeText, modeBrush) = v.Mode switch
        {
            ShellMode.AdminUnlocked => (Texts.Get("session.adminUnlocked"), "Warn"),
            ShellMode.TechMode => (Texts.Get("session.techMode"), "Warn"),
            _ => cash ? (Texts.Get("session.cash"), "Success") : (Texts.Get("session.wallet"), "Accent"),
        };
        ModeText.Text = modeText;
        ModeText.Foreground = (Brush)FindResource(modeBrush);
        ModeBadge.BorderBrush = (Brush)FindResource(modeBrush);

        UsedText.Text = v.UsedSeconds is { } used ? Money.FormatDuration(TimeSpan.FromSeconds(used)) : "—";

        // Qolgan vaqt: naqd "chiqquncha" sessiyada chegara yo'q
        var unlimited = inSession && cash && v.PrepaidMinutes is null && v.PrepaidAmountTiyin is null;
        string left;
        var leftBrush = "Accent";
        if (unlimited) left = Texts.Get("panel.unlimited");
        else if (inSession && v.SecondsLeft is { } secLeft)
        {
            var m = secLeft / 60;
            left = Money.FormatDuration(TimeSpan.FromSeconds(secLeft));
            leftBrush = m <= 10 ? "Danger" : m <= 30 ? "Warn" : "Accent";
        }
        else left = "—";
        LeftText.Text = left;
        var lb = (SolidColorBrush)FindResource(leftBrush);
        LeftText.Foreground = lb;
        LeftBox.BorderBrush = new SolidColorBrush(Color.FromArgb(0x80, lb.Color.R, lb.Color.G, lb.Color.B));
        LeftBox.Background = new SolidColorBrush(Color.FromArgb(0x14, lb.Color.R, lb.Color.G, lb.Color.B));
        LeftText.FontSize = unlimited ? 20 : 26;
        DockSeat.Text = v.PcNumber?.ToString(CultureInfo.InvariantCulture) ?? "ClubPass";
        DockLeft.Text = inSession ? left : "";
        DockLeft.Foreground = lb;
        DockLeft.Visibility = inSession ? Visibility.Visible : Visibility.Collapsed;

        RenderMoney(v, inSession);

        OfflineText.Visibility = inSession && !v.Connected ? Visibility.Visible : Visibility.Collapsed;
        if (inSession && !v.Connected && v.PaidSecondsLeft is { } s)
        {
            OfflineText.Text = Texts.Get("session.offline", Money.FormatDuration(TimeSpan.FromSeconds(s)));
        }
        WarningText.Visibility = inSession && v.WarningMinutesLeft is not null ? Visibility.Visible : Visibility.Collapsed;
        if (v.WarningMinutesLeft is { } w) WarningText.Text = Texts.Get("warn.title", w) + " · " + Texts.Get(cash ? "warn.cash" : "warn.wallet");

        // Buyurtma faqat mijoz sessiyasida
        OrderTab.Visibility = inSession ? Visibility.Visible : Visibility.Collapsed;
        OrdersTab.Visibility = inSession ? Visibility.Visible : Visibility.Collapsed;
        if (!inSession) SetTab(Tab.None);
        if (_payMode != v.PayMode)
        {
            _payMode = v.PayMode;
            PayWallet.IsEnabled = !cash;
            if (cash) PayCash.IsChecked = true;
            else PayWallet.IsChecked = true;
        }

        ActionButton.Visibility = v.Mode is ShellMode.InSession or ShellMode.TechMode ? Visibility.Visible : Visibility.Collapsed;
        ActionButton.Content = v.Mode == ShellMode.TechMode ? Texts.Get("session.techExit") : Texts.Get("panel.exit");
        TabsGrid.Visibility = inSession ? Visibility.Visible : Visibility.Collapsed;

        // "Yashirish" hammaga (mijoz o'yin paytida panelni o'ng chetga yashiradi). Texnik rejimdan
        // chiqilsa — holat tiklanadi. Faqat rejim o'zgarganda qo'llaymiz — har render'da emas
        // (Topmost kartaning keraksiz qayta joylashishi to'laekran o'yinni minimize qilmasin).
        var tech = v.Mode == ShellMode.TechMode;
        if (_lastTech != tech)
        {
            var wasTech = _lastTech == true;
            _lastTech = tech;
            if (wasTech && !tech && _techHidden)
            {
                _techHidden = false;
                ApplyVisibility();
            }
            // Yopilgan panel: texnik rejimda Pusk paneliga, mijoz rejimida pastki chapdagi tugmaga
            else if (_closed) ApplyVisibility();
        }

        if (!ReferenceEquals(_renderedOrders, v.Orders)) RenderOrders(v.Orders);
        UpdateTabs();
    }

    /// <summary>Hamyon: balans va ishlatilgan; naqd summa bilan: to'langan · ishlatildi · qolgan; naqd: to'lanadi</summary>
    private void RenderMoney(ShellView v, bool inSession)
    {
        MoneyGrid.Children.Clear();
        MoneyGrid.ColumnDefinitions.Clear();
        MoneyGrid.Visibility = inSession ? Visibility.Visible : Visibility.Collapsed;
        if (!inSession) return;

        var charged = v.TotalChargedTiyin ?? 0;
        var cells = new List<(string Label, string Value, string Brush)>();
        if (v.PayMode != PayMode.Cash)
        {
            cells.Add((Texts.Get("panel.balance"), v.BalanceTiyin is { } b ? Money.FormatSum(b) : "—", "Accent"));
            cells.Add((Texts.Get("panel.usedSum"), Money.FormatSum(charged), "Text"));
        }
        else if (v.PrepaidAmountTiyin is { } paid)
        {
            cells.Add((Texts.Get("panel.paid"), Money.FormatSum(paid), "Text"));
            cells.Add((Texts.Get("panel.usedSum"), Money.FormatSum(charged), "Warn"));
            cells.Add((Texts.Get("panel.left"), Money.FormatSum(Math.Max(0, paid - charged)), "Success"));
        }
        else
        {
            cells.Add((Texts.Get("panel.toPay"), Money.FormatSum(charged), "Warn"));
        }

        for (var i = 0; i < cells.Count; i++)
        {
            if (i > 0) MoneyGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(8) });
            MoneyGrid.ColumnDefinitions.Add(new ColumnDefinition());
            var (label, value, brush) = cells[i];
            var stack = new StackPanel();
            stack.Children.Add(new TextBlock { Text = label, FontSize = 11, Foreground = (Brush)FindResource("Muted"), TextTrimming = TextTrimming.CharacterEllipsis });
            stack.Children.Add(new TextBlock
            {
                Text = value,
                FontSize = cells.Count > 2 ? 14 : 17,
                FontWeight = FontWeights.Bold,
                Foreground = (Brush)FindResource(brush),
                TextTrimming = TextTrimming.CharacterEllipsis,
            });
            var cell = new Border
            {
                Background = (Brush)FindResource("Glass"),
                CornerRadius = new CornerRadius(12),
                Padding = new Thickness(12, 8, 12, 8),
                Child = stack,
            };
            Grid.SetColumn(cell, i * 2);
            MoneyGrid.Children.Add(cell);
        }
    }

    public void SetCatalog(CatalogPayload catalog)
    {
        _catalog = catalog;
        _items.Clear();
        MenuList.Children.Clear();
        foreach (var category in catalog.Menu)
        {
            MenuList.Children.Add(new TextBlock
            {
                Text = category.Name.ToUpperInvariant(),
                FontSize = 11,
                FontWeight = FontWeights.Bold,
                Foreground = (Brush)FindResource("Accent"),
                Margin = new Thickness(0, 10, 0, 4),
            });
            foreach (var item in category.Items)
            {
                _items[item.Id] = item;
                MenuList.Children.Add(ItemRow(item));
            }
        }
        if (catalog.Menu.Count == 0)
        {
            MenuList.Children.Add(new TextBlock { Text = Texts.Get("order.emptyMenu"), Foreground = (Brush)FindResource("Muted") });
        }
        // Menyudan olib tashlangan mahsulotlar savatdan ham chiqadi
        foreach (var id in _cart.Keys.Where(id => !_items.ContainsKey(id)).ToList()) _cart.Remove(id);
        SetCart();
        UpdateCart();
    }

    public void ShowOrderResult(OrderResultData r)
    {
        _sending = false;
        if (r.Ok)
        {
            _cart.Clear();
            NoteBox.Text = "";
            SetCart();
            OrderMessage.Foreground = (Brush)FindResource("Success");
            OrderMessage.Text = Texts.Get("order.sent");
        }
        else
        {
            OrderMessage.Foreground = (Brush)FindResource("Danger");
            OrderMessage.Text = r.Error ?? Texts.Get("order.failed");
        }
        UpdateCart();
    }

    /// <summary>
    /// To'laekran o'yin old planda bo'lsa panel sichqoncha uchun "shaffof" bo'ladi: bosish o'yinga
    /// o'tadi, panel fokus olmaydi va sudralmaydi. O'yindan chiqilganda (Win+D, Alt+Tab) odatdagidek.
    /// </summary>
    private void UpdateGameMode()
    {
        var game = IsVisible && GameOverlay.ForegroundIsFullscreenGame();
        if (game == _gameMode) return;
        _gameMode = game;
        GameOverlay.SetClickThrough(new System.Windows.Interop.WindowInteropHelper(this).Handle, game);
        if (!game && _placePending)
        {
            _placePending = false;
            PlaceInCorner();
        }
    }

    public void PlaceInCorner()
    {
        if (WindowState == WindowState.Minimized) return;
        // O'yin ekran rejimini almashtirganda (800×600) yoki panel o'lchami o'zgarganda Topmost oynani
        // o'yin ustida ko'chirmaymiz: to'laekran o'yin fokusni yo'qotib yig'iladi, panel esa o'yin
        // o'lchamidagi burchakda qolib ketardi. O'yindan chiqilganda joylashtiramiz.
        if (_gameMode || GameOverlay.ForegroundIsFullscreenGame())
        {
            _placePending = true;
            return;
        }
        var area = SystemParameters.WorkArea;
        if (_closed)
        {
            // Pusk tugmasi joyi — pastki chap burchak
            Left = area.Left;
            Top = area.Bottom - ActualHeight;
            return;
        }
        if (_techHidden)
        {
            // Yashirilganda til ekran chetiga yopishadi (panel turgan balandlikda)
            Left = area.Right - ActualWidth;
            Top = Math.Clamp((_customPos?.Y ?? area.Top + 4), area.Top, Math.Max(area.Top, area.Bottom - ActualHeight));
            return;
        }
        if (_customPos is { } p)
        {
            var (x, y) = ClampToScreen(p.X, p.Y);
            Left = x;
            Top = y;
            return;
        }
        Left = area.Right - ActualWidth - 4;
        Top = area.Top + 4;
    }

    /// <summary>Karta ekrandan (barcha monitorlar) chiqib ketmasin: kamida sarlavhasi ko'rinib tursin</summary>
    private (double X, double Y) ClampToScreen(double x, double y)
    {
        var l = SystemParameters.VirtualScreenLeft;
        var t = SystemParameters.VirtualScreenTop;
        var r = l + SystemParameters.VirtualScreenWidth;
        var b = t + SystemParameters.VirtualScreenHeight;
        var w = ActualWidth > 0 ? ActualWidth : 400;
        return (Math.Clamp(x, l, Math.Max(l, r - w)), Math.Clamp(y, t, Math.Max(t, b - 120)));
    }

    /// <summary>Sessiya tugadi: Windows sozlamalari qaytariladi, panel ham boshlang'ich holatga</summary>
    public void ResetSettings()
    {
        QuickSettings.Reset();
        _brightness = 100;
        _section = SettingsSection.None;
        BuildSettings();
    }

    // ---------- Sozlamalar ----------

    private void BuildSettings()
    {
        SettingsIcons.Children.Clear();
        GpuIcons.Children.Clear();
        SettingsIcons.Children.Add(SettingsIcon(SettingsSection.Sound, QuickSettings.Muted == true ? "" : "", "set.sound"));
        SettingsIcons.Children.Add(SettingsIcon(SettingsSection.Mic, "", "set.mic"));
        SettingsIcons.Children.Add(SettingsIcon(SettingsSection.Mouse, "", "set.mouse"));
        SettingsIcons.Children.Add(SettingsIcon(SettingsSection.Display, "\uE8AF", "set.display"));
        SettingsIcons.Children.Add(SettingsIcon(SettingsSection.Keyboard, "", "set.layout"));
        foreach (var (vendor, target) in GpuPanel.Available()) GpuIcons.Children.Add(GpuButton(vendor, target));
        GpuIcons.Visibility = GpuIcons.Children.Count > 0 ? Visibility.Visible : Visibility.Collapsed;

        SettingsContent.Children.Clear();
        var showBody = _section != SettingsSection.None && !_collapsed;
        if (showBody && SettingsBody.Visibility != Visibility.Visible) FadeIn(SettingsBody);
        SettingsBody.Visibility = showBody ? Visibility.Visible : Visibility.Collapsed;
        switch (_section)
        {
            case SettingsSection.Sound:
                SettingsContent.Children.Add(Toggle("set.mute", QuickSettings.Muted == true, on =>
                {
                    QuickSettings.Muted = on;
                    BuildSettings();
                }));
                SettingsContent.Children.Add(SliderRow("set.volume", 0, 100, (QuickSettings.Volume ?? 0.5f) * 100, "{0:0}%",
                    v => QuickSettings.Volume = (float)(v / 100)));
                AddOutputs();
                break;
            case SettingsSection.Mic:
                SettingsContent.Children.Add(Toggle("set.micMute", QuickSettings.MicMuted == true, on => QuickSettings.MicMuted = on));
                break;
            case SettingsSection.Mouse:
                SettingsContent.Children.Add(SliderRow("set.mouseSpeed", 1, 20, QuickSettings.MouseSpeed, "{0:0}",
                    v => QuickSettings.MouseSpeed = (int)Math.Round(v)));
                SettingsContent.Children.Add(SliderRow("set.doubleClick", 200, 900, QuickSettings.DoubleClickMs, "{0:0} ms",
                    v => QuickSettings.DoubleClickMs = (int)Math.Round(v)));
                SettingsContent.Children.Add(Toggle("set.mouseSwap", QuickSettings.ButtonsSwapped, on => QuickSettings.ButtonsSwapped = on));
                break;
            case SettingsSection.Display:
                SettingsContent.Children.Add(SliderRow("set.brightness", 40, 100, _brightness, "{0:0}%", v =>
                {
                    _brightness = v;
                    QuickSettings.SetBrightness(v / 100);
                }));
                AddDisplayModes();
                break;
            case SettingsSection.Keyboard:
                var current = QuickSettings.CurrentLayout();
                var row = new WrapPanel();
                foreach (var (code, klid) in QuickSettings.Layouts)
                {
                    var b = Chip(code, code == current);
                    b.Click += (_, _) =>
                    {
                        QuickSettings.SetLayout(klid);
                        BuildSettings();
                    };
                    row.Children.Add(b);
                }
                SettingsContent.Children.Add(Label("set.layout"));
                SettingsContent.Children.Add(row);
                break;
            case SettingsSection.None:
            default:
                break;
        }
    }

    /// <summary>NVIDIA / AMD sozlamalari — brend rangidagi tugma (dasturi topilmasa yo'q)</summary>
    private Button GpuButton(GpuPanel.Vendor vendor, string target)
    {
        var nvidia = vendor == GpuPanel.Vendor.Nvidia;
        var color = (Color)ColorConverter.ConvertFromString(nvidia ? "#76B900" : "#ED1C24");
        var b = new Button
        {
            Style = (Style)FindResource("ChipButton"),
            Padding = new Thickness(8, 5, 8, 5),
            Margin = new Thickness(0, 0, 6, 0),
            ToolTip = Texts.Get("set.gpu"),
            Background = new SolidColorBrush(Color.FromArgb(0x26, color.R, color.G, color.B)),
            BorderBrush = new SolidColorBrush(color),
            Foreground = new SolidColorBrush(color),
            FontWeight = FontWeights.Black,
            FontSize = 11,
            Content = nvidia ? "NVIDIA" : "AMD",
        };
        b.Click += async (_, _) =>
        {
            b.IsEnabled = false;
            try
            {
                GpuPanelRequested?.Invoke();
                // Xizmat siyosatni olishga ulgursin (dastur uni faqat ishga tushishda o'qiydi)
                await Task.Delay(700);
                if (!await GpuPanel.OpenAsync(target)) MessageBox.Show(Texts.Get("set.gpuMissing"), Texts.Get("confirm.title"));
            }
            finally
            {
                b.IsEnabled = true;
            }
        };
        return b;
    }

    private Button SettingsIcon(SettingsSection section, string glyph, string tooltipKey)
    {
        var active = _section == section;
        var b = new Button
        {
            Style = (Style)FindResource("ChipButton"),
            Padding = new Thickness(10, 6, 10, 6),
            Margin = new Thickness(0, 0, 6, 0),
            ToolTip = Texts.Get(tooltipKey),
        };
        ApplyActive(b, active);
        b.Content = Ico.Bound(glyph, 16, b);
        b.Click += (_, _) =>
        {
            _section = _section == section ? SettingsSection.None : section;
            if (_collapsed) SetCollapsed(false);
            BuildSettings();
        };
        return b;
    }

    private TextBlock Label(string key) => new()
    {
        Text = Texts.Get(key),
        FontSize = 12,
        Foreground = (Brush)FindResource("Muted"),
        Margin = new Thickness(0, 4, 0, 6),
    };

    /// <summary>Ovoz chiqishi: naushnik / kolonka (bir nechta qurilma bo'lsa — almashtirish)</summary>
    private void AddOutputs()
    {
        var outputs = QuickSettings.Outputs();
        if (outputs.Count == 0) return;
        var current = QuickSettings.CurrentOutputId();
        var row = new WrapPanel();
        foreach (var o in outputs)
        {
            var kind = Texts.Get(o.IsHeadphones ? "set.headphones" : "set.speakers");
            var name = o.Name.Length > 26 ? o.Name[..25] + "…" : o.Name;
            var b = Chip(kind + " · " + name, o.Id == current);
            b.ToolTip = o.Name;
            b.Click += (_, _) =>
            {
                QuickSettings.SetOutput(o.Id);
                BuildSettings();
            };
            row.Children.Add(b);
        }
        SettingsContent.Children.Add(Label("set.output"));
        SettingsContent.Children.Add(row);
    }

    /// <summary>Ekran chastotasi (Hz) va o'lchami — drayver bir nechta rejim bersagina ko'rinadi</summary>
    private void AddDisplayModes()
    {
        var cur = QuickSettings.CurrentDisplay();
        if (cur is null) return;
        var rates = QuickSettings.RefreshRates();
        if (rates.Count > 1)
        {
            var row = new WrapPanel();
            foreach (var hz in rates)
            {
                var b = Chip(hz.ToString(CultureInfo.InvariantCulture) + " Hz", hz == cur.Hz);
                b.Click += (_, _) => ApplyDisplayChange(() => QuickSettings.SetRefreshRate(hz));
                row.Children.Add(b);
            }
            SettingsContent.Children.Add(Label("set.refreshRate"));
            SettingsContent.Children.Add(row);
        }
        var sizes = QuickSettings.Resolutions();
        if (sizes.Count > 1)
        {
            var row = new WrapPanel();
            foreach (var (w, h) in sizes)
            {
                var b = Chip(string.Create(CultureInfo.InvariantCulture, $"{w}×{h}"), w == cur.Width && h == cur.Height);
                b.Click += (_, _) => ApplyDisplayChange(() => QuickSettings.SetResolution(w, h));
                row.Children.Add(b);
            }
            SettingsContent.Children.Add(Label("set.resolution"));
            SettingsContent.Children.Add(row);
        }
    }

    private void ApplyDisplayChange(Func<bool> change)
    {
        if (!change())
        {
            MessageBox.Show(Texts.Get("set.displayFailed"), Texts.Get("confirm.title"));
        }
        BuildSettings();
        PlaceInCorner();
    }

    private StackPanel SliderRow(string key, double min, double max, double value, string format, Action<double> apply)
    {
        var valueText = new TextBlock
        {
            FontSize = 12,
            FontWeight = FontWeights.Bold,
            Foreground = (Brush)FindResource("Accent"),
            Text = string.Format(CultureInfo.InvariantCulture, format, value),
        };
        var head = new DockPanel();
        DockPanel.SetDock(valueText, Dock.Right);
        head.Children.Add(valueText);
        head.Children.Add(Label(key));
        var slider = new Slider
        {
            Minimum = min,
            Maximum = max,
            Value = Math.Clamp(value, min, max),
            IsMoveToPointEnabled = true,
            Foreground = (Brush)FindResource("Accent"),
        };
        slider.ValueChanged += (_, e) =>
        {
            valueText.Text = string.Format(CultureInfo.InvariantCulture, format, e.NewValue);
            apply(e.NewValue);
        };
        var stack = new StackPanel { Margin = new Thickness(0, 0, 0, 6) };
        stack.Children.Add(head);
        stack.Children.Add(slider);
        return stack;
    }

    private CheckBox Toggle(string key, bool value, Action<bool> apply)
    {
        var c = new CheckBox
        {
            Content = Texts.Get(key),
            IsChecked = value,
            Foreground = (Brush)FindResource("Text"),
            Margin = new Thickness(0, 4, 0, 8),
            FontSize = 13,
        };
        c.Click += (_, _) => apply(c.IsChecked == true);
        return c;
    }

    private Button Chip(string text, bool active)
    {
        var b = new Button
        {
            Content = text,
            Style = (Style)FindResource("ChipButton"),
            Margin = new Thickness(0, 0, 8, 8),
            Padding = new Thickness(16, 6, 16, 6),
            FontWeight = FontWeights.SemiBold,
        };
        ApplyActive(b, active);
        return b;
    }

    /// <summary>Panelning barcha tanlanadigan tugmalari uchun bitta ko'rinish: faol — tiniq neon, aks holda ramka</summary>
    private void ApplyActive(Button b, bool active)
    {
        b.Background = active ? (Brush)FindResource("AccentSoft") : Brushes.Transparent;
        b.BorderBrush = active ? (Brush)FindResource("Accent") : (Brush)FindResource("Line");
        b.Foreground = active ? (Brush)FindResource("Accent") : (Brush)FindResource("Text");
    }

    // ---------- Ko'chirish, chetga yashirish, yopish ----------

    /// <summary>Kartaning bo'sh joyidan ushlab sudrash (tugma, maydon, slayder o'z bosilishini o'zi oladi)</summary>
    private void OnDragCard(object sender, System.Windows.Input.MouseButtonEventArgs e)
    {
        if (e.ButtonState != System.Windows.Input.MouseButtonState.Pressed) return;
        try
        {
            DragMove();
        }
        catch (InvalidOperationException)
        {
            return; // tugma allaqachon qo'yib yuborilgan
        }
        var (x, y) = ClampToScreen(Left, Top);
        Left = x;
        Top = y;
        _customPos = new Point(x, y);
    }

    private void OnHideCard(object sender, RoutedEventArgs e)
    {
        _techHidden = true;
        ApplyVisibility();
    }

    private void OnShowCard(object sender, RoutedEventArgs e)
    {
        _techHidden = false;
        ApplyVisibility();
    }

    private void OnCloseCard(object sender, RoutedEventArgs e) => SetClosed(true);

    private void OnReopenCard(object sender, RoutedEventArgs e) => SetClosed(false);

    private void SetClosed(bool closed)
    {
        _closed = closed;
        if (!closed) _techHidden = false;
        ApplyVisibility();
    }

    /// <summary>
    /// Karta / chetdagi til / pastki chapdagi tugma. Texnik rejimda yopilgan karta Windows Pusk paneliga
    /// kichraytiriladi (mijoz rejimida Pusk paneli yashirin — o'rniga o'sha joyda o'z tugmamiz).
    /// </summary>
    private void ApplyVisibility()
    {
        var toTaskbar = _closed && _view.Mode == ShellMode.TechMode;
        if (toTaskbar)
        {
            CardRoot.Visibility = Visibility.Visible;
            TechPill.Visibility = Visibility.Collapsed;
            DockPill.Visibility = Visibility.Collapsed;
            ShowInTaskbar = true;
            WindowState = WindowState.Minimized;
            return;
        }
        // Avval ShowInTaskbar — StateChanged qayta ochishni ikkinchi marta chaqirmasin
        ShowInTaskbar = false;
        if (WindowState != WindowState.Normal) WindowState = WindowState.Normal;
        CardRoot.Visibility = _closed || _techHidden ? Visibility.Collapsed : Visibility.Visible;
        TechPill.Visibility = !_closed && _techHidden ? Visibility.Visible : Visibility.Collapsed;
        DockPill.Visibility = _closed ? Visibility.Visible : Visibility.Collapsed;
        // O'lcham o'zgarmasa ham (masalan, qayta ochishda) joy tiklansin
        Dispatcher.BeginInvoke(PlaceInCorner, System.Windows.Threading.DispatcherPriority.Loaded);
    }

    private void OnCollapse(object sender, RoutedEventArgs e) => SetCollapsed(!_collapsed);

    private void SetCollapsed(bool collapsed)
    {
        _collapsed = collapsed;
        Details.Visibility = collapsed ? Visibility.Collapsed : Visibility.Visible;
        ApplyTexts();
        BuildSettings();
    }

    // ---------- Buyurtma ----------

    private Border ItemRow(CatalogMenuItem item)
    {
        var row = new DockPanel();

        // Mahsulot rasmi — chapda (thumbnail)
        var thumb = Thumb(item);
        DockPanel.SetDock(thumb, Dock.Left);
        row.Children.Add(thumb);

        var qty = new TextBlock
        {
            Width = 26,
            TextAlignment = TextAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            FontWeight = FontWeights.Bold,
            Foreground = (Brush)FindResource("Accent"),
        };
        var controls = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
        controls.Children.Add(SmallButton("−", () => Change(item.Id, -1)));
        controls.Children.Add(qty);
        controls.Children.Add(SmallButton("+", () => Change(item.Id, +1)));
        DockPanel.SetDock(controls, Dock.Right);
        row.Children.Add(controls);

        var label = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        label.Children.Add(new TextBlock
        {
            Text = item.Name,
            FontSize = 14,
            FontWeight = FontWeights.SemiBold,
            TextTrimming = TextTrimming.CharacterEllipsis,
        });
        label.Children.Add(new TextBlock
        {
            Text = Money.FormatSum(Money.ParseTiyin(item.Price)),
            FontSize = 12,
            FontWeight = FontWeights.SemiBold,
            Foreground = (Brush)FindResource("Accent"),
            Margin = new Thickness(0, 1, 0, 0),
        });
        row.Children.Add(label);
        return new Border
        {
            Child = row,
            Tag = (item.Id, qty),
            Background = (Brush)FindResource("Glass"),
            CornerRadius = new CornerRadius(12),
            Padding = new Thickness(8, 6, 8, 6),
            Margin = new Thickness(0, 0, 0, 8),
        };
    }

    /// <summary>Menyu mahsuloti rasmi (46×46): asset:/https — fon'da yuklanadi; yo'q yoki xato — nom harfi.</summary>
    private Border Thumb(CatalogMenuItem item)
    {
        var grid = new Grid();
        // Placeholder — mahsulot nomining birinchi harfi (rasm yuklanmaguncha / xatoda ko'rinadi)
        var letter = string.IsNullOrWhiteSpace(item.Name) ? "•" : item.Name.Trim()[..1].ToUpperInvariant();
        grid.Children.Add(new TextBlock
        {
            Text = letter,
            FontSize = 18,
            FontWeight = FontWeights.Bold,
            Foreground = (Brush)FindResource("Accent"),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        });

        var uri = Backgrounds.ImageUri(item.PhotoUrl, _view.ServerUrl);
        if (uri is not null)
        {
            try
            {
                // Standart (OnDemand) kesh — rasm fon'da yuklanadi, UI bloklanmaydi; xatoda bo'sh qoladi (harf ko'rinadi)
                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.UriSource = uri;
                bmp.DecodePixelWidth = 96;
                bmp.EndInit();
                grid.Children.Add(new Image { Source = bmp, Stretch = Stretch.UniformToFill });
            }
            catch (Exception)
            {
                // xato — placeholder harf qoladi
            }
        }

        return new Border
        {
            Width = 46,
            Height = 46,
            CornerRadius = new CornerRadius(10),
            Background = (Brush)FindResource("Glass"),
            BorderBrush = (Brush)FindResource("Line"),
            BorderThickness = new Thickness(1),
            Margin = new Thickness(0, 0, 10, 0),
            ClipToBounds = true,
            VerticalAlignment = VerticalAlignment.Center,
            Child = grid,
        };
    }

    private Button SmallButton(string text, Action onClick)
    {
        var b = new Button
        {
            Content = text,
            Width = 30,
            Height = 30,
            FontSize = 16,
            Style = (Style)FindResource("ChipButton"),
            Padding = new Thickness(0),
        };
        b.Click += (_, _) => onClick();
        return b;
    }

    private void Change(string itemId, int delta)
    {
        var next = Math.Clamp((_cart.TryGetValue(itemId, out var q) ? q : 0) + delta, 0, 20);
        if (next == 0) _cart.Remove(itemId);
        else _cart[itemId] = next;
        OrderMessage.Text = "";
        SetCart();
        UpdateCart();
    }

    /// <summary>Qator yonidagi sonlarni savatga moslash</summary>
    private void SetCart()
    {
        foreach (var row in MenuList.Children.OfType<Border>())
        {
            if (row.Tag is not (string id, TextBlock qty)) continue;
            qty.Text = _cart.TryGetValue(id, out var q) ? q.ToString(CultureInfo.InvariantCulture) : "";
            row.BorderBrush = (Brush)FindResource("Accent");
            row.BorderThickness = new Thickness(_cart.ContainsKey(id) ? 1 : 0);
        }
    }

    private long CartTotalTiyin() =>
        _cart.Sum(p => _items.TryGetValue(p.Key, out var i) ? Money.ParseTiyin(i.Price) * p.Value : 0);

    private void UpdateCart()
    {
        CartTotal.Text = Money.FormatSum(CartTotalTiyin());
        SubmitButton.IsEnabled = _cart.Count > 0 && !_sending;
        SubmitButton.Opacity = SubmitButton.IsEnabled ? 1 : 0.5;
    }

    /// <summary>Ochilgan bo'lim/tab silliq paydo bo'ladi</summary>
    private static void FadeIn(UIElement e) =>
        e.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(160)));

    private void UpdateTabs()
    {
        if (_tab == Tab.Order && OrderPanel.Visibility != Visibility.Visible) FadeIn(OrderPanel);
        if (_tab == Tab.Orders && OrdersPanel.Visibility != Visibility.Visible) FadeIn(OrdersPanel);
        if (_tab == Tab.Chat && ChatPanel.Visibility != Visibility.Visible) FadeIn(ChatPanel);
        OrderPanel.Visibility = _tab == Tab.Order ? Visibility.Visible : Visibility.Collapsed;
        OrdersPanel.Visibility = _tab == Tab.Orders ? Visibility.Visible : Visibility.Collapsed;
        ChatPanel.Visibility = _tab == Tab.Chat ? Visibility.Visible : Visibility.Collapsed;
        StyleTab(OrderTab, _tab == Tab.Order);
        StyleTab(OrdersTab, _tab == Tab.Orders);
        StyleTab(ChatTab, _tab == Tab.Chat);
        RenderChatTab();
    }

    /// <summary>Tab almashadi; suhbat tabiga kirish/chiqish xizmatga bildiriladi</summary>
    private void SetTab(Tab tab)
    {
        if (tab == _tab) return;
        var wasChat = _tab == Tab.Chat;
        _tab = tab;
        if (wasChat != (tab == Tab.Chat)) ChatOpenChanged?.Invoke(tab == Tab.Chat);
    }

    private void StyleTab(Button b, bool active)
    {
        ApplyActive(b, active);
        b.FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal;
    }

    private void RenderOrders(IReadOnlyList<OrderView> orders)
    {
        _renderedOrders = orders;
        OrdersList.Children.Clear();
        OrdersEmpty.Visibility = orders.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        OrdersTab.Content = orders.Count > 0 ? Texts.Get("panel.myOrders") + " · " + orders.Count : Texts.Get("panel.myOrders");
        foreach (var o in orders.Take(6))
        {
            var items = string.Join(", ", o.Items.Select(i => i.Name + " ×" + i.Qty));
            var cancelled = o.Status == "CANCELLED";
            var statusBrush = o.Status switch
            {
                "DELIVERED" => "Success",
                "CANCELLED" => "Muted",
                "ACCEPTED" => "Warn",
                _ => "Accent",
            };
            var head = new DockPanel();
            var total = new TextBlock { Text = Money.FormatSum(Money.ParseTiyin(o.Total)), FontWeight = FontWeights.Bold, FontSize = 13 };
            DockPanel.SetDock(total, Dock.Right);
            head.Children.Add(total);
            head.Children.Add(new TextBlock
            {
                Text = Texts.Get("order.status." + o.Status),
                FontSize = 12,
                FontWeight = FontWeights.Bold,
                Foreground = (Brush)FindResource(statusBrush),
            });
            var body = new StackPanel();
            body.Children.Add(head);
            body.Children.Add(new TextBlock
            {
                Text = items,
                FontSize = 12,
                TextWrapping = TextWrapping.Wrap,
                Foreground = (Brush)FindResource(cancelled ? "Muted" : "Text"),
                Margin = new Thickness(0, 3, 0, 0),
            });
            // Vaqt · "administrator yozdi" · naqd to'lanadi
            var meta = new WrapPanel { Margin = new Thickness(0, 3, 0, 0) };
            meta.Children.Add(new TextBlock
            {
                Text = o.CreatedAt.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture),
                FontSize = 11,
                Foreground = (Brush)FindResource("Muted"),
            });
            if (o.ByStaff)
            {
                meta.Children.Add(new TextBlock { Text = " · " + Texts.Get("order.byStaff"), FontSize = 11, Foreground = (Brush)FindResource("Accent") });
            }
            if (o.PayMethod == PayMode.Cash && !o.Paid && !cancelled)
            {
                meta.Children.Add(new TextBlock { Text = " · " + Texts.Get("order.cashDue"), FontSize = 11, Foreground = (Brush)FindResource("Warn") });
            }
            body.Children.Add(meta);
            OrdersList.Children.Add(new Border
            {
                Child = body,
                Background = (Brush)FindResource("Glass"),
                CornerRadius = new CornerRadius(10),
                Padding = new Thickness(10, 8, 10, 8),
                Margin = new Thickness(0, 0, 0, 6),
                Opacity = cancelled ? 0.6 : 1,
            });
        }
    }

    private void OnOrderTab(object sender, RoutedEventArgs e)
    {
        SetTab(_tab == Tab.Order ? Tab.None : Tab.Order);
        OrderMessage.Text = "";
        UpdateTabs();
        if (_tab == Tab.Order) Activate(); // izoh yozish uchun fokus
    }

    private void OnOrdersTab(object sender, RoutedEventArgs e)
    {
        SetTab(_tab == Tab.Orders ? Tab.None : Tab.Orders);
        UpdateTabs();
    }

    // ---------- Administrator bilan suhbat ----------

    private void OnChatTab(object sender, RoutedEventArgs e)
    {
        SetTab(_tab == Tab.Chat ? Tab.None : Tab.Chat);
        SetChatMessage("", "Muted");
        UpdateTabs();
        if (_tab == Tab.Chat)
        {
            Activate(); // yozish uchun fokus
            ChatBox.Focus();
            ChatScroll.ScrollToEnd();
        }
    }

    /// <summary>Xizmatdan: suhbat yoki o'qilmaganlar o'zgardi</summary>
    public void SetChat(ChatView chat)
    {
        // Tab yopiq paytda yangi javob keldi — qisqa ovoz
        if (chat.Unread > _chat.Unread && _tab != Tab.Chat && IsVisible) System.Media.SystemSounds.Asterisk.Play();
        _chat = chat;
        RenderChat();
    }

    public void ShowChatResult(ChatResultData r)
    {
        _chatSending = false;
        if (r.Ok)
        {
            if (!r.IsCall) ChatBox.Text = "";
            SetChatMessage(r.IsCall ? Texts.Get("chat.callSent") : "", "Success");
        }
        else
        {
            var text = r.Status == 429 ? Texts.Get("chat.tooMany")
                : r.Error is null && r.Status is null ? Texts.Get("chat.offline")
                : r.Error ?? Texts.Get("chat.failed");
            SetChatMessage(text, "Danger");
        }
        UpdateChatControls();
    }

    private void RenderChat()
    {
        ChatList.Children.Clear();
        ChatEmpty.Visibility = _chat.Messages.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        foreach (var m in _chat.Messages) ChatList.Children.Add(Bubble(m));
        RenderChatTab();
        UpdateChatControls();
        if (_tab == Tab.Chat) Dispatcher.BeginInvoke(ChatScroll.ScrollToEnd);
    }

    /// <summary>Tab yozuvi va o'qilmaganlar belgisi</summary>
    private void RenderChatTab()
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
        row.Children.Add(new TextBlock { Text = Texts.Get("panel.chat"), Foreground = ChatTab.Foreground, VerticalAlignment = VerticalAlignment.Center });
        if (_chat.Unread > 0 && _tab != Tab.Chat)
        {
            row.Children.Add(new Border
            {
                Background = (Brush)FindResource("Danger"),
                CornerRadius = new CornerRadius(9),
                MinWidth = 18,
                Height = 18,
                Padding = new Thickness(5, 0, 5, 0),
                Margin = new Thickness(6, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock
                {
                    Text = _chat.Unread > 9 ? "9+" : _chat.Unread.ToString(CultureInfo.InvariantCulture),
                    FontSize = 11,
                    FontWeight = FontWeights.Bold,
                    Foreground = Brushes.White,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center,
                },
            });
        }
        ChatTab.Content = row;
    }

    /// <summary>Xodim — chapda (neon), mijoz — o'ngda; chaqiruv belgisi bilan</summary>
    private Border Bubble(ChatMessageView m)
    {
        var staff = m.Sender == ChatSender.Staff;
        var body = new StackPanel();
        var text = m.IsCall && string.IsNullOrWhiteSpace(m.Body) ? Texts.Get("chat.callSent") : m.Body;
        var line = new TextBlock { TextWrapping = TextWrapping.Wrap, FontSize = 13 };
        if (m.IsCall)
        {
            line.Inlines.Add(new System.Windows.Documents.InlineUIContainer(new Ico
            {
                Glyph = "\uEA8F",
                Size = 13,
                Foreground = (Brush)FindResource("Danger"),
                Margin = new Thickness(0, 0, 6, -2),
            }) { BaselineAlignment = BaselineAlignment.Center });
        }
        line.Inlines.Add(new System.Windows.Documents.Run(text));
        body.Children.Add(line);
        body.Children.Add(new TextBlock
        {
            Text = m.CreatedAt.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture),
            FontSize = 10,
            Foreground = (Brush)FindResource("Muted"),
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(0, 2, 0, 0),
        });
        return new Border
        {
            Child = body,
            MaxWidth = 280,
            HorizontalAlignment = staff ? HorizontalAlignment.Left : HorizontalAlignment.Right,
            Background = staff ? new SolidColorBrush(Color.FromArgb(0x26, 0x22, 0xD3, 0xEE)) : (Brush)FindResource("Glass"),
            BorderBrush = staff ? new SolidColorBrush(Color.FromArgb(0x4D, 0x22, 0xD3, 0xEE)) : Brushes.Transparent,
            BorderThickness = new Thickness(1),
            CornerRadius = staff ? new CornerRadius(4, 14, 14, 14) : new CornerRadius(14, 4, 14, 14),
            Padding = new Thickness(10, 6, 10, 6),
            Margin = new Thickness(0, 0, 0, 6),
        };
    }

    private void OnChatKeyDown(object sender, System.Windows.Input.KeyEventArgs e)
    {
        // Enter — yuborish, Shift+Enter — yangi qator
        if (e.Key == System.Windows.Input.Key.Enter && System.Windows.Input.Keyboard.Modifiers != System.Windows.Input.ModifierKeys.Shift)
        {
            SendChat(ChatBox.Text, false);
            e.Handled = true;
        }
    }

    private void OnChatSend(object sender, RoutedEventArgs e) => SendChat(ChatBox.Text, false);

    private void OnCall(object sender, RoutedEventArgs e) => SendChat(null, true);

    private void SendChat(string? body, bool isCall)
    {
        var text = string.IsNullOrWhiteSpace(body) ? null : body.Trim();
        if (_chatSending || (text is null && !isCall)) return;
        _chatSending = true;
        SetChatMessage(Texts.Get("chat.sending"), "Muted");
        UpdateChatControls();
        ChatSendRequested?.Invoke(new ChatSendData(text, isCall));
    }

    private void UpdateChatControls()
    {
        ChatSendButton.IsEnabled = !_chatSending && !string.IsNullOrWhiteSpace(ChatBox.Text);
        CallButton.IsEnabled = !_chatSending;
        CallButton.Opacity = CallButton.IsEnabled ? 1 : 0.5;
    }

    private void SetChatMessage(string text, string brush)
    {
        ChatMessage.Text = text;
        ChatMessage.Foreground = (Brush)FindResource(brush);
        ChatMessage.Visibility = text.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
    }

    private void OnSubmit(object sender, RoutedEventArgs e)
    {
        if (_cart.Count == 0 || _sending) return;
        _sending = true;
        UpdateCart();
        OrderMessage.Text = Texts.Get("order.sending");
        OrderMessage.Foreground = (Brush)FindResource("Muted");
        OrderRequested?.Invoke(new OrderRequestData(
            PayCash.IsChecked == true ? PayMode.Cash : PayMode.Wallet,
            _cart.Select(p => new OrderItemInput(p.Key, p.Value)).ToList(),
            string.IsNullOrWhiteSpace(NoteBox.Text) ? null : NoteBox.Text.Trim()));
    }

    private void OnAction(object sender, RoutedEventArgs e)
    {
        if (_view.Mode == ShellMode.TechMode)
        {
            TechExitRequested?.Invoke();
            return;
        }
        var answer = MessageBox.Show(
            Texts.Get("session.endConfirm"), Texts.Get("confirm.title"), MessageBoxButton.YesNo, MessageBoxImage.Question);
        if (answer == MessageBoxResult.Yes) EndRequested?.Invoke();
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = true;
        base.OnClosing(e);
    }
}
