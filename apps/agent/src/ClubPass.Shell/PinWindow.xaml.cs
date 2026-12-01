using System.Windows;
using System.Windows.Input;
using ClubPass.Core.Ipc;

namespace ClubPass.Shell;

/// <summary>Texnik rejim PIN'i. Tekshiruv xizmatda (offline ham), bu oyna faqat kiritadi.</summary>
public partial class PinWindow : Window
{
    public PinWindow()
    {
        InitializeComponent();
        TitleText.Text = Texts.Get("pin.title");
        PromptText.Text = Texts.Get("pin.prompt");
        OkButton.Content = Texts.Get("pin.ok");
        CancelButton.Content = Texts.Get("pin.cancel");
        Loaded += (_, _) => PinBox.Focus();
    }

    public event Action<string>? Submitted;

    public void ShowResult(PinResultData r)
    {
        if (r.Ok)
        {
            Close();
            return;
        }
        ErrorText.Text = Texts.Maybe("pin." + r.Result) ?? r.Result;
        PinBox.Clear();
        OkButton.IsEnabled = true;
        PinBox.Focus();
    }

    private void OnOk(object sender, RoutedEventArgs e)
    {
        if (PinBox.Password.Length == 0) return;
        OkButton.IsEnabled = false;
        ErrorText.Text = "";
        Submitted?.Invoke(PinBox.Password);
    }

    private void OnCancel(object sender, RoutedEventArgs e) => Close();

    private void OnKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) OnOk(sender, e);
        if (e.Key == Key.Escape) Close();
    }
}
