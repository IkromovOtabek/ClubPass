using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// O'yin ish stoli: mijoz akkauntida Windows qobig'i (explorer) o'rniga shu oyna turadi va faqat
/// admin katalogiga kiritgan o'yin/dasturlarni ochadi. Texnik rejimda Explorer'ni ochish mumkin.
/// </summary>
public partial class LauncherWindow : Window
{
    private IReadOnlyList<CatalogGame> _games = [];

    public LauncherWindow()
    {
        InitializeComponent();
        ExplorerButton.Content = Texts.Get("launcher.explorer");
        EmptyText.Text = Texts.Get("launcher.empty");
        Cover();
    }

    public void Render(ShellView v)
    {
        ClubText.Text = v.ClubName ?? "ClubPass";
        TitleText.Text = Texts.Get("launcher.title");
        TechBar.Visibility = v.Mode == ShellMode.TechMode ? Visibility.Visible : Visibility.Collapsed;
    }

    public void SetCatalog(CatalogPayload catalog)
    {
        _games = catalog.Games;
        Tiles.Children.Clear();
        foreach (var game in _games) Tiles.Children.Add(Tile(game));
        EmptyText.Visibility = _games.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>Ish stoli sifatida — boshqa oynalar ostida, butun ekranda</summary>
    public void Cover()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Left;
        Top = area.Top;
        Width = area.Width;
        Height = area.Height;
    }

    private Button Tile(CatalogGame game)
    {
        var icon = new Border
        {
            Width = 96,
            Height = 96,
            CornerRadius = new CornerRadius(16),
            Background = (Brush)FindResource("Accent"),
            Child = new TextBlock
            {
                Text = game.Name.Length > 0 ? game.Name[..1].ToUpperInvariant() : "?",
                FontSize = 44,
                FontWeight = FontWeights.Bold,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            },
        };
        if (Uri.TryCreate(game.IconUrl, UriKind.Absolute, out var iconUri) && iconUri.Scheme == Uri.UriSchemeHttps)
        {
            try
            {
                icon.Child = new Image { Source = new BitmapImage(iconUri), Stretch = Stretch.UniformToFill };
            }
            catch (Exception)
            {
                // ikonka yuklanmasa — harf qoladi
            }
        }
        var content = new StackPanel { Width = 150 };
        content.Children.Add(icon);
        content.Children.Add(new TextBlock
        {
            Text = game.Name,
            FontSize = 15,
            TextAlignment = TextAlignment.Center,
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 10, 0, 0),
        });
        icon.HorizontalAlignment = HorizontalAlignment.Center;

        var button = new Button
        {
            Content = content,
            Margin = new Thickness(0, 0, 24, 24),
            Padding = new Thickness(12),
            Background = (Brush)FindResource("Panel"),
            BorderThickness = new Thickness(0),
            Cursor = System.Windows.Input.Cursors.Hand,
            ToolTip = game.Name,
        };
        button.Click += (_, _) => Launch(game);
        return button;
    }

    private static void Launch(CatalogGame game)
    {
        if (!File.Exists(game.ExePath))
        {
            MessageBox.Show(Texts.Get("launcher.notInstalled", game.Name), Texts.Get("confirm.title"));
            return;
        }
        try
        {
            using var p = Process.Start(new ProcessStartInfo(game.ExePath, game.Args ?? "")
            {
                UseShellExecute = true,
                WorkingDirectory = Path.GetDirectoryName(game.ExePath) ?? "",
            });
        }
        catch (Exception e)
        {
            MessageBox.Show(Texts.Get("launcher.failed", game.Name) + "\n" + e.Message, Texts.Get("confirm.title"));
        }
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
}
