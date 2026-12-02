using System.IO;
using System.Media;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// Qolgan vaqt 30 / 20 / 10 daqiqadan o'tganda: signal + ovozli xabar (Windows SAPI) va ekran tepasida
/// neon ogohlantirish. Har sessiyada har chegara bir marta; sessiya boshida allaqachon past bo'lgan
/// chegaralar e'lon qilinmaydi. O'zbekcha ovoz Windows'da odatda yo'q — turkcha ovoz bo'lsa o'qiydi,
/// aks holda faqat signal.
/// </summary>
internal sealed class TimeAlerts
{
    private static readonly int[] Thresholds = [30, 20, 10];

    private string? _sessionId;
    private int? _lastMinutes;
    private readonly HashSet<int> _done = [];
    private AlertWindow? _window;
    private object? _voice;
    private bool _voiceFailed;

    public void Observe(ShellView v)
    {
        if (v.Mode != ShellMode.InSession || v.SessionId is null)
        {
            _sessionId = null;
            _lastMinutes = null;
            _done.Clear();
            _window?.Hide();
            return;
        }
        if (v.SessionId != _sessionId)
        {
            _sessionId = v.SessionId;
            _lastMinutes = null;
            _done.Clear();
        }
        if (v.MinutesLeft is not { } m) return;

        if (_lastMinutes is null)
        {
            // Boshlang'ich qiymat: undan past yoki teng chegaralar o'tib bo'lingan
            foreach (var t in Thresholds.Where(t => m <= t)) _done.Add(t);
        }
        else
        {
            var crossed = Thresholds.Where(t => !_done.Contains(t) && m <= t).ToList();
            if (crossed.Count > 0)
            {
                foreach (var t in crossed) _done.Add(t);
                Fire(crossed.Min(), v.PayMode == PayMode.Cash);
            }
        }
        _lastMinutes = m;
    }

    private void Fire(int minutes, bool cash)
    {
        Chime();
        Speak(Texts.Get(cash ? "warn.voiceCash" : "warn.voiceWallet", minutes));
        _window ??= new AlertWindow();
        _window.ShowAlert(Texts.Get("warn.title", minutes), Texts.Get(cash ? "warn.cash" : "warn.wallet"));
    }

    // ---------- Signal: xotirada yasalgan WAV (ikki notali "ding") ----------

    private static byte[]? _chime;

    private static void Chime()
    {
        try
        {
            _chime ??= BuildChime();
            using var ms = new MemoryStream(_chime);
            using var player = new SoundPlayer(ms);
            player.Play();
        }
        catch (Exception)
        {
            // ovoz qurilmasi yo'q — faqat ekran
        }
    }

    private static byte[] BuildChime()
    {
        const int rate = 22050;
        var notes = new (double Hz, double Sec)[] { (880, 0.18), (1320, 0.32) };
        var samples = new List<short>();
        foreach (var (hz, sec) in notes)
        {
            var n = (int)(rate * sec);
            for (var i = 0; i < n; i++)
            {
                var env = Math.Exp(-4.0 * i / n);
                samples.Add((short)(Math.Sin(2 * Math.PI * hz * i / rate) * env * 9000));
            }
        }
        using var ms = new MemoryStream();
        using var w = new BinaryWriter(ms);
        var data = samples.Count * 2;
        w.Write("RIFF"u8.ToArray());
        w.Write(36 + data);
        w.Write("WAVEfmt "u8.ToArray());
        w.Write(16);
        w.Write((short)1);
        w.Write((short)1);
        w.Write(rate);
        w.Write(rate * 2);
        w.Write((short)2);
        w.Write((short)16);
        w.Write("data"u8.ToArray());
        w.Write(data);
        foreach (var s in samples) w.Write(s);
        w.Flush();
        return ms.ToArray();
    }

    // ---------- Ovoz: SAPI (COM, kechiktirilgan bog'lanish) ----------

    private void Speak(string text)
    {
        if (_voiceFailed) return;
        try
        {
            if (_voice is null)
            {
                var type = Type.GetTypeFromProgID("SAPI.SpVoice");
                if (type is null)
                {
                    _voiceFailed = true;
                    return;
                }
                _voice = Activator.CreateInstance(type);
            }
            dynamic voice = _voice!;
            // ru → 419; uz → turkcha (41F) bo'lsa; topilmasa gapirmaydi
            var wanted = Texts.Language == Texts.Ru ? "419" : "41F";
            dynamic? match = null;
            foreach (var token in voice.GetVoices())
            {
                string lang = token.GetAttribute("Language") ?? "";
                if (lang.Split(';').Any(l => string.Equals(l.Trim(), wanted, StringComparison.OrdinalIgnoreCase)))
                {
                    match = token;
                    break;
                }
            }
            if (match is null) return;
            voice.Voice = match;
            voice.Speak(text, 1 /* SVSFlagsAsync */);
        }
        catch (Exception)
        {
            _voiceFailed = true;
        }
    }

    /// <summary>Ekran tepasidagi neon ogohlantirish (bosilmaydi, 8 soniyada yo'qoladi)</summary>
    private sealed class AlertWindow : Window
    {
        private readonly TextBlock _title = new() { FontSize = 30, FontWeight = FontWeights.Black, HorizontalAlignment = HorizontalAlignment.Center };
        private readonly TextBlock _text = new() { FontSize = 17, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 6, 0, 0) };
        private readonly DispatcherTimer _hide = new() { Interval = TimeSpan.FromSeconds(8) };

        public AlertWindow()
        {
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            Topmost = true;
            ShowInTaskbar = false;
            ShowActivated = false;
            IsHitTestVisible = false;
            SizeToContent = SizeToContent.WidthAndHeight;
            var warn = (Brush)Application.Current.FindResource("Warn");
            _title.Foreground = warn;
            _text.Foreground = (Brush)Application.Current.FindResource("Text");
            var stack = new StackPanel();
            stack.Children.Add(new TextBlock
            {
                Text = "",
                FontFamily = (FontFamily)Application.Current.FindResource("IconFont"),
                FontSize = 40,
                Foreground = warn,
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 0, 0, 8),
            });
            stack.Children.Add(_title);
            stack.Children.Add(_text);
            Content = new Border
            {
                Margin = new Thickness(30),
                Padding = new Thickness(44, 24, 44, 26),
                CornerRadius = new CornerRadius(24),
                Background = (Brush)Application.Current.FindResource("Panel"),
                BorderBrush = warn,
                BorderThickness = new Thickness(2),
                Effect = (System.Windows.Media.Effects.Effect)Application.Current.FindResource("AmberGlow"),
                Child = stack,
            };
            _hide.Tick += (_, _) =>
            {
                _hide.Stop();
                var fade = new DoubleAnimation(0, TimeSpan.FromMilliseconds(400));
                fade.Completed += (_, _) => Hide();
                BeginAnimation(OpacityProperty, fade);
            };
            SizeChanged += (_, _) => Place();
        }

        public void ShowAlert(string title, string text)
        {
            _title.Text = title;
            _text.Text = text;
            BeginAnimation(OpacityProperty, null);
            Opacity = 1;
            Show();
            Place();
            _hide.Stop();
            _hide.Start();
        }

        private void Place()
        {
            var area = SystemParameters.WorkArea;
            Left = area.Left + (area.Width - ActualWidth) / 2;
            Top = area.Top + 40;
        }
    }
}
