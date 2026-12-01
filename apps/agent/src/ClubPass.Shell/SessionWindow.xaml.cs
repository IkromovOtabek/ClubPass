using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using ClubPass.Core;
using ClubPass.Core.Ipc;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// O'ng burchakdagi doimiy panel (ochiq rejimda yopilmaydi): foydalanilgan vaqt, hisobdagi summa,
/// bar buyurtmasi (menyu, hamyon/naqd), mening buyurtmalarim, "Chiqish".
/// </summary>
public partial class SessionWindow : Window
{
    private readonly Dictionary<string, int> _cart = [];
    private readonly Dictionary<string, CatalogMenuItem> _items = [];
    private ShellMode _mode;
    private string? _payMode;
    private IReadOnlyList<OrderView>? _renderedOrders;
    private bool _sending;

    public SessionWindow()
    {
        InitializeComponent();
        UsedLabel.Text = Texts.Get("panel.used");
        OrderButton.Content = Texts.Get("panel.order");
        CartTotalLabel.Text = Texts.Get("order.total");
        PayWallet.Content = Texts.Get("order.payWallet");
        PayCash.Content = Texts.Get("order.payCash");
        SubmitButton.Content = Texts.Get("order.submit");
        OrdersTitle.Text = Texts.Get("order.mine");
        SizeChanged += (_, _) => PlaceInCorner();
        UpdateCart();
    }

    public event Action? EndRequested;
    public event Action? TechExitRequested;
    public event Action<OrderRequestData>? OrderRequested;

    public void Render(ShellView v)
    {
        _mode = v.Mode;
        PcText.Text = v.PcNumber is { } n ? Texts.Get("session.pc", n) : "";
        var inSession = v.Mode == ShellMode.InSession;

        ModeText.Text = v.Mode switch
        {
            ShellMode.AdminUnlocked => Texts.Get("session.adminUnlocked"),
            ShellMode.TechMode => Texts.Get("session.techMode"),
            _ => v.PayMode == PayMode.Cash ? Texts.Get("panel.cash") : "",
        };

        UsedText.Text = v.UsedSeconds is { } used ? Money.FormatDuration(TimeSpan.FromSeconds(used)) : "—";
        if (v.PayMode == PayMode.Cash)
        {
            MoneyLabel.Text = Texts.Get("panel.toPay");
            MoneyText.Text = Money.FormatSum(v.TotalChargedTiyin ?? 0);
        }
        else
        {
            MoneyLabel.Text = Texts.Get("panel.balance");
            MoneyText.Text = v.BalanceTiyin is { } b ? Money.FormatSum(b) : "—";
        }
        LeftText.Text = inSession && v.MinutesLeft is { } m ? Texts.Get("session.left", m) : "";

        OfflineText.Visibility = inSession && !v.Connected ? Visibility.Visible : Visibility.Collapsed;
        if (inSession && !v.Connected && v.PaidSecondsLeft is { } s)
        {
            OfflineText.Text = Texts.Get("session.offline", Money.FormatDuration(TimeSpan.FromSeconds(s)));
        }
        WarningText.Visibility = inSession && v.WarningMinutesLeft is not null ? Visibility.Visible : Visibility.Collapsed;
        if (v.WarningMinutesLeft is { } w) WarningText.Text = Texts.Get("session.warning", w);

        // Buyurtma faqat mijoz sessiyasida
        OrderButton.Visibility = inSession ? Visibility.Visible : Visibility.Collapsed;
        if (!inSession) OrderPanel.Visibility = Visibility.Collapsed;
        if (_payMode != v.PayMode)
        {
            _payMode = v.PayMode;
            PayWallet.IsEnabled = v.PayMode != PayMode.Cash;
            if (v.PayMode == PayMode.Cash) PayCash.IsChecked = true;
            else PayWallet.IsChecked = true;
        }

        ActionButton.Visibility = v.Mode is ShellMode.InSession or ShellMode.TechMode ? Visibility.Visible : Visibility.Collapsed;
        ActionButton.Content = v.Mode == ShellMode.TechMode ? Texts.Get("session.techExit") : Texts.Get("panel.exit");

        if (!ReferenceEquals(_renderedOrders, v.Orders)) RenderOrders(v.Orders);
        UpdateOrderButton();
    }

    public void SetCatalog(CatalogPayload catalog)
    {
        _items.Clear();
        MenuList.Children.Clear();
        foreach (var category in catalog.Menu)
        {
            MenuList.Children.Add(new TextBlock
            {
                Text = category.Name,
                FontSize = 13,
                FontWeight = FontWeights.SemiBold,
                Foreground = (Brush)FindResource("Muted"),
                Margin = new Thickness(0, 8, 0, 4),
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
            OrderMessage.Foreground = (Brush)FindResource("Accent");
            OrderMessage.Text = Texts.Get("order.sent");
        }
        else
        {
            OrderMessage.Foreground = (Brush)FindResource("Danger");
            OrderMessage.Text = r.Error ?? Texts.Get("order.failed");
        }
        UpdateCart();
    }

    public void PlaceInCorner()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Right - ActualWidth - 16;
        Top = area.Top + 16;
    }

    private DockPanel ItemRow(CatalogMenuItem item)
    {
        var row = new DockPanel { Margin = new Thickness(0, 2, 0, 2) };
        var qty = new TextBlock { Width = 24, TextAlignment = TextAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Tag = item.Id };
        var minus = SmallButton("−", () => Change(item.Id, -1));
        var plus = SmallButton("+", () => Change(item.Id, +1));
        var controls = new StackPanel { Orientation = Orientation.Horizontal };
        controls.Children.Add(minus);
        controls.Children.Add(qty);
        controls.Children.Add(plus);
        DockPanel.SetDock(controls, Dock.Right);
        row.Children.Add(controls);
        var label = new StackPanel();
        label.Children.Add(new TextBlock { Text = item.Name, FontSize = 14, TextTrimming = TextTrimming.CharacterEllipsis });
        label.Children.Add(new TextBlock
        {
            Text = Money.FormatSum(Money.ParseTiyin(item.Price)),
            FontSize = 12,
            Foreground = (Brush)FindResource("Muted"),
        });
        row.Children.Add(label);
        return row;
    }

    private static Button SmallButton(string text, Action onClick)
    {
        var b = new Button
        {
            Content = text,
            Width = 28,
            Height = 28,
            FontSize = 16,
            Background = new SolidColorBrush(Color.FromRgb(0x3A, 0x3F, 0x4A)),
            Foreground = Brushes.White,
            BorderThickness = new Thickness(0),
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
        foreach (var row in MenuList.Children.OfType<DockPanel>())
        {
            var qty = row.Children.OfType<StackPanel>().First().Children.OfType<TextBlock>().First();
            var id = (string)qty.Tag;
            qty.Text = _cart.TryGetValue(id, out var q) ? q.ToString(System.Globalization.CultureInfo.InvariantCulture) : "";
        }
    }

    private long CartTotalTiyin() =>
        _cart.Sum(p => _items.TryGetValue(p.Key, out var i) ? Money.ParseTiyin(i.Price) * p.Value : 0);

    private void UpdateCart()
    {
        CartTotal.Text = Money.FormatSum(CartTotalTiyin());
        SubmitButton.IsEnabled = _cart.Count > 0 && !_sending;
    }

    private void UpdateOrderButton() =>
        OrderButton.Content = OrderPanel.Visibility == Visibility.Visible ? Texts.Get("panel.hideOrder") : Texts.Get("panel.order");

    private void RenderOrders(IReadOnlyList<OrderView> orders)
    {
        _renderedOrders = orders;
        OrdersList.Children.Clear();
        OrdersBlock.Visibility = orders.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        foreach (var o in orders.Take(5))
        {
            var items = string.Join(", ", o.Items.Select(i => i.Name + " ×" + i.Qty));
            var status = Texts.Get("order.status." + o.Status);
            var pay = o.PayMethod == PayMode.Cash && !o.Paid && o.Status != "CANCELLED" ? " · " + Texts.Get("order.cashDue") : "";
            OrdersList.Children.Add(new TextBlock
            {
                Text = status + " — " + Money.FormatSum(Money.ParseTiyin(o.Total)) + pay + "\n" + items,
                FontSize = 12,
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 4, 0, 0),
                Foreground = (Brush)FindResource(o.Status == "CANCELLED" ? "Muted" : "Text"),
            });
        }
    }

    private void OnToggleOrder(object sender, RoutedEventArgs e)
    {
        OrderPanel.Visibility = OrderPanel.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
        OrderMessage.Text = "";
        UpdateOrderButton();
        if (OrderPanel.Visibility == Visibility.Visible) Activate(); // izoh yozish uchun fokus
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
        if (_mode == ShellMode.TechMode)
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
