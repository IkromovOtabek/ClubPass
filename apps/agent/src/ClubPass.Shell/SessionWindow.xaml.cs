using System.ComponentModel;
using System.Windows;
using ClubPass.Core;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>Ochiq rejimdagi kichik oyna: qolgan vaqt, balans, ogohlantirish, "Tugatish".</summary>
public partial class SessionWindow : Window
{
    private ShellMode _mode;

    public SessionWindow()
    {
        InitializeComponent();
        SizeChanged += (_, _) => PlaceInCorner();
    }

    public event Action? EndRequested;
    public event Action? TechExitRequested;

    public void Render(ShellView v)
    {
        _mode = v.Mode;
        PcText.Text = v.PcNumber is { } n ? Texts.Get("session.pc", n) : "";

        switch (v.Mode)
        {
            case ShellMode.InSession:
                ModeText.Text = "";
                LeftText.Text = v.MinutesLeft is { } m ? Texts.Get("session.left", m) : "";
                BalanceText.Text = Texts.Get("session.balance", Money.FormatSum(v.BalanceTiyin ?? 0));
                ActionButton.Content = Texts.Get("session.end");
                ActionButton.Visibility = Visibility.Visible;
                break;
            case ShellMode.AdminUnlocked:
                ModeText.Text = Texts.Get("session.adminUnlocked");
                LeftText.Text = "";
                BalanceText.Text = "";
                ActionButton.Visibility = Visibility.Collapsed;
                break;
            case ShellMode.TechMode:
                ModeText.Text = Texts.Get("session.techMode");
                LeftText.Text = "";
                BalanceText.Text = "";
                ActionButton.Content = Texts.Get("session.techExit");
                ActionButton.Visibility = Visibility.Visible;
                break;
        }

        // Aloqa yo'q: to'langan vaqt tugashi bilan qulflanadi
        if (v.Mode == ShellMode.InSession && !v.Connected && v.PaidSecondsLeft is { } s)
        {
            OfflineText.Text = Texts.Get("session.offline", Money.FormatDuration(TimeSpan.FromSeconds(s)));
            OfflineText.Visibility = Visibility.Visible;
        }
        else
        {
            OfflineText.Visibility = Visibility.Collapsed;
        }

        if (v.WarningMinutesLeft is { } w && v.Mode == ShellMode.InSession)
        {
            WarningText.Text = Texts.Get("session.warning", w);
            WarningText.Visibility = Visibility.Visible;
        }
        else
        {
            WarningText.Visibility = Visibility.Collapsed;
        }
    }

    public void PlaceInCorner()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Right - ActualWidth - 16;
        Top = area.Bottom - ActualHeight - 16;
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
