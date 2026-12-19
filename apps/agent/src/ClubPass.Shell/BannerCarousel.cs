using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using ClubPass.Core.Protocol;

namespace ClubPass.Shell;

/// <summary>
/// Ekran bannerlari karuseli (admin «Bannerlar», `/pc-preview`dagi `BannerCarousel` bilan bir xil):
/// slaydlar ustma-ust, joriysi silliq paydo bo'ladi; oraliq tugaganda keyingisi, sichqoncha ustida — to'xtaydi.
/// Pastda nuqtalar, chetlarda strelkalar. Ekrandan olinganda taymer to'xtaydi.
/// </summary>
internal sealed class BannerCarousel : Grid
{
    private readonly List<Grid> _slides = [];
    private readonly List<Border> _dots = [];
    /// <summary>Slayd videosi (yo'q — null); faqat joriy slayd videosi o'ynaydi</summary>
    private readonly List<MediaPlayer?> _videos = [];
    private readonly DispatcherTimer _timer;
    private int _index;

    /// <param name="onAction">Tugma bosilganda (GAME — o'yinni ochish); null — GAME tugmasi ko'rsatilmaydi (qulf ekrani)</param>
    public BannerCarousel(
        IReadOnlyList<CatalogBanner> banners,
        TimeSpan interval,
        string? serverUrl,
        double height,
        Action<CatalogBanner>? onAction)
    {
        Height = height;
        ClipToBounds = true;
        foreach (var b in banners)
        {
            var video = Backgrounds.ImageUri(b.VideoUrl, serverUrl) is { } videoUri ? Video(videoUri, _slides.Count) : null;
            var slide = Slide(b, serverUrl, height, onAction, video);
            _videos.Add(video);
            slide.Opacity = _slides.Count == 0 ? 1 : 0;
            slide.IsHitTestVisible = _slides.Count == 0;
            _slides.Add(slide);
            Children.Add(slide);
        }
        if (_slides.Count > 1)
        {
            Children.Add(Arrow("‹", HorizontalAlignment.Left, -1));
            Children.Add(Arrow("›", HorizontalAlignment.Right, 1));
            var dots = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Bottom,
                Margin = new Thickness(0, 0, 0, 12),
            };
            for (var i = 0; i < _slides.Count; i++)
            {
                var n = i;
                var dot = new Border { Height = 6, CornerRadius = new CornerRadius(3), Margin = new Thickness(3, 0, 3, 0), Cursor = Cursors.Hand };
                dot.MouseLeftButtonUp += (_, _) => Show(n);
                _dots.Add(dot);
                dots.Children.Add(dot);
            }
            Children.Add(dots);
            UpdateDots();
        }

        _timer = new DispatcherTimer { Interval = interval };
        _timer.Tick += (_, _) => Show(_index + 1);
        MouseEnter += (_, _) => _timer.Stop();
        MouseLeave += (_, _) => Restart();
        Loaded += (_, _) =>
        {
            Restart();
            PlayCurrent();
        };
        Unloaded += (_, _) =>
        {
            _timer.Stop();
            // Oyna yashirilsa/karusel almashtirilsa video to'xtaydi (qayta ko'rsatilganda Loaded davom ettiradi)
            foreach (var v in _videos) v?.Pause();
        };
    }

    /// <summary>
    /// Ovozsiz, takrorlanadigan video (UI elementisiz MediaPlayer — layout'ga ta'sir qilmaydi);
    /// fayl keshga yuklangach ochiladi
    /// </summary>
    private MediaPlayer Video(Uri uri, int index)
    {
        var player = new MediaPlayer { IsMuted = true };
        player.MediaEnded += (_, _) =>
        {
            player.Position = TimeSpan.Zero;
            player.Play();
        };
        BannerVideoCache.Load(uri, local =>
        {
            player.Open(local);
            if (index == _index && IsLoaded) player.Play();
        });
        return player;
    }

    /// <summary>Video bilan to'ldirish: nisbat saqlanadi, o'ng tomonga taqaladi (chap qismi matn uchun)</summary>
    private static DrawingBrush VideoFill(MediaPlayer player)
    {
        var drawing = new VideoDrawing { Player = player, Rect = new Rect(0, 0, 1246, 170) };
        player.MediaOpened += (_, _) =>
        {
            if (player.NaturalVideoWidth > 0 && player.NaturalVideoHeight > 0)
            {
                drawing.Rect = new Rect(0, 0, player.NaturalVideoWidth, player.NaturalVideoHeight);
            }
        };
        return new DrawingBrush(drawing)
        {
            Stretch = Stretch.UniformToFill,
            AlignmentX = AlignmentX.Right,
            AlignmentY = AlignmentY.Center,
        };
    }

    private void PlayCurrent()
    {
        for (var i = 0; i < _videos.Count; i++)
        {
            if (_videos[i] is not { } v || v.Source is null) continue;
            if (i == _index && IsLoaded) v.Play();
            else v.Pause();
        }
    }

    private void Restart()
    {
        _timer.Stop();
        if (_slides.Count > 1 && IsLoaded && !IsMouseOver) _timer.Start();
    }

    private void Show(int index)
    {
        if (_slides.Count == 0) return;
        var next = ((index % _slides.Count) + _slides.Count) % _slides.Count;
        if (next == _index) return;
        Fade(_slides[_index], 0);
        _slides[_index].IsHitTestVisible = false;
        _index = next;
        Fade(_slides[_index], 1);
        _slides[_index].IsHitTestVisible = true;
        UpdateDots();
        PlayCurrent();
        Restart();
    }

    private static void Fade(UIElement el, double to) =>
        el.BeginAnimation(OpacityProperty, new DoubleAnimation(to, TimeSpan.FromMilliseconds(600))
        {
            EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseInOut },
        });

    private void UpdateDots()
    {
        for (var i = 0; i < _dots.Count; i++)
        {
            var active = i == _index;
            _dots[i].Width = active ? 24 : 6;
            _dots[i].Background = new SolidColorBrush(active ? Colors.White : Color.FromArgb(0x66, 0xFF, 0xFF, 0xFF));
        }
    }

    private Border Arrow(string glyph, HorizontalAlignment side, int delta)
    {
        var arrow = new Border
        {
            Width = 40,
            Height = 40,
            CornerRadius = new CornerRadius(20),
            Background = new SolidColorBrush(Color.FromArgb(0x66, 0, 0, 0)),
            HorizontalAlignment = side,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(12, 0, 12, 0),
            Cursor = Cursors.Hand,
            Opacity = 0,
            Child = new TextBlock
            {
                Text = glyph,
                FontSize = 26,
                Foreground = Brushes.White,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, -4, 0, 0),
            },
        };
        arrow.MouseLeftButtonUp += (_, _) => Show(_index + delta);
        // Strelkalar faqat sichqoncha karusel ustida bo'lganda ko'rinadi
        MouseEnter += (_, _) => arrow.Opacity = 1;
        MouseLeave += (_, _) => arrow.Opacity = 0;
        return arrow;
    }

    /// <summary>Rasm bilan to'ldirish: nisbat saqlanadi, ortig'i markazdan kesiladi (Image UniformToFill chap-tepadan kesadi)</summary>
    private static ImageBrush Fill(ImageSource src) => new(src)
    {
        Stretch = Stretch.UniformToFill,
        AlignmentX = AlignmentX.Center,
        AlignmentY = AlignmentY.Center,
    };

    /// <summary>Rasm nisbati (en/bo'y) ma'lum bo'lganda — tarmoqdan yuklanadigan rasm uchun yuklanib bo'lgach</summary>
    private static void WhenSized(BitmapImage bmp, Action<double> onAspect)
    {
        void Fire()
        {
            if (bmp.PixelHeight > 0) onAspect((double)bmp.PixelWidth / bmp.PixelHeight);
        }
        if (bmp.IsDownloading) bmp.DownloadCompleted += (_, _) => Fire();
        else Fire();
    }

    /// <summary>Slayd: xira rasm fon, o'ngda rasm (o'yin — muqova) yoki to'liq video fon; chapda belgi, sarlavha, matn, tugma</summary>
    private static Grid Slide(CatalogBanner b, string? serverUrl, double height, Action<CatalogBanner>? onAction, MediaPlayer? video)
    {
        var primary = Themes.Current.Primary;
        var secondary = Themes.Current.Secondary;
        var content = new Grid
        {
            Background = new LinearGradientBrush(Themes.WithAlpha(primary, 0x55), Themes.WithAlpha(secondary, 0x55), 0),
        };
        if (video is not null)
        {
            content.Background = Brushes.Black;
            content.Children.Add(new Border { Background = VideoFill(video) });
        }
        else if (Backgrounds.ImageUri(b.ImageUrl, serverUrl) is { } uri)
        {
            try
            {
                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.UriSource = uri;
                bmp.DecodePixelWidth = 1600;
                bmp.CacheOption = BitmapCacheOption.OnLoad;
                bmp.EndInit();
                content.Children.Add(new Image { Source = bmp, Stretch = Stretch.UniformToFill, Opacity = 0.55, Effect = new BlurEffect { Radius = 40 } });
                if (b.IsGame)
                {
                    // Muqova — rasmning o'z nisbatida (kvadrat logo ham, vertikal poster ham to'liq ko'rinadi);
                    // juda cho'zilgan rasm markazdan kesiladi, eni banner enining 45% idan oshmaydi
                    var coverH = height - 36;
                    var cover = new Border
                    {
                        Height = coverH,
                        Width = coverH * 0.75,
                        Margin = new Thickness(0, 0, 48, 0),
                        HorizontalAlignment = HorizontalAlignment.Right,
                        VerticalAlignment = VerticalAlignment.Center,
                        Background = Fill(bmp),
                    };
                    RenderOptions.SetBitmapScalingMode(cover, BitmapScalingMode.HighQuality);
                    WhenSized(bmp, aspect => cover.Width = coverH * Math.Clamp(aspect, 0.6, 1.9));
                    content.SizeChanged += (_, e) => cover.MaxWidth = Math.Max(0, e.NewSize.Width * 0.45);
                    Themes.Shape(cover, 14);
                    content.Children.Add(cover);
                }
                else
                {
                    // Reklama rasmi — o'ng 62% da, markazdan kesiladi, chap cheti xiralashib fonga qo'shiladi
                    var promo = new Grid();
                    promo.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(38, GridUnitType.Star) });
                    promo.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(62, GridUnitType.Star) });
                    var pic = new Border
                    {
                        Background = Fill(bmp),
                        OpacityMask = new LinearGradientBrush(
                            [new GradientStop(Colors.Transparent, 0), new GradientStop(Colors.Black, 0.35)],
                            0),
                    };
                    RenderOptions.SetBitmapScalingMode(pic, BitmapScalingMode.HighQuality);
                    Grid.SetColumn(pic, 1);
                    promo.Children.Add(pic);
                    content.Children.Add(promo);
                }
            }
            catch (Exception)
            {
                // rasm yuklanmasa — faqat rang fon
            }
        }
        content.Children.Add(new Border
        {
            Background = new LinearGradientBrush(
                [
                    new GradientStop(Color.FromArgb(video is null ? (byte)0xD9 : (byte)0x99, 0, 0, 0), 0),
                    new GradientStop(Color.FromArgb(video is null ? (byte)0x73 : (byte)0x26, 0, 0, 0), 0.5),
                    new GradientStop(Colors.Transparent, 1),
                ],
                0),
        });

        var info = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(40, 0, 0, 0), MaxWidth = 900, HorizontalAlignment = HorizontalAlignment.Left };
        // Matn rasm ustiga chiqmasin — kenglikning 60% igacha
        content.SizeChanged += (_, e) => info.MaxWidth = Math.Clamp(e.NewSize.Width * 0.6 - 40, 200, 900);
        info.Children.Add(new Border
        {
            Background = new SolidColorBrush(b.IsGame ? primary : secondary),
            CornerRadius = new CornerRadius(12),
            Padding = new Thickness(12, 4, 12, 4),
            HorizontalAlignment = HorizontalAlignment.Left,
            Child = new TextBlock
            {
                Text = Texts.Get(b.IsGame ? "banner.game" : "banner.promo"),
                FontSize = 12,
                FontWeight = FontWeights.Bold,
                Foreground = b.IsGame ? Brushes.Black : Brushes.White,
            },
        });
        info.Children.Add(new TextBlock
        {
            Text = b.Title,
            FontSize = height >= 220 ? 44 : 34,
            FontWeight = FontWeights.Black,
            TextTrimming = TextTrimming.CharacterEllipsis,
            Margin = new Thickness(0, 8, 0, 0),
        });
        if (b.Body is { Length: > 0 } body)
        {
            info.Children.Add(new TextBlock
            {
                Text = body,
                FontSize = 17,
                Foreground = new SolidColorBrush(Color.FromArgb(0xC0, 0xFF, 0xFF, 0xFF)),
                TextWrapping = TextWrapping.Wrap,
                TextTrimming = TextTrimming.CharacterEllipsis,
                MaxHeight = 48, // 2 qator
                Margin = new Thickness(0, 4, 0, 0),
            });
        }
        var label = b.ButtonText ?? (b.IsGame ? Texts.Get("launcher.play") : null);
        // Qulf ekranida o'yin ochib bo'lmaydi — GAME tugmasi faqat o'yinlar oynasida
        if (label is not null && (!b.IsGame || onAction is not null))
        {
            var button = new Button
            {
                Style = (Style)Application.Current.FindResource("ActionButton"),
                Background = b.IsGame ? new SolidColorBrush(primary) : Brushes.White,
                Foreground = Brushes.Black,
                Padding = new Thickness(28, 10, 28, 10),
                FontSize = 16,
                FontWeight = FontWeights.Black,
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(0, 14, 0, 0),
                Content = (b.IsGame ? "▶  " : "") + label.ToUpperInvariant(),
            };
            button.Click += (_, _) => onAction?.Invoke(b);
            Themes.Shape(button, 12);
            info.Children.Add(button);
        }
        content.Children.Add(info);
        Themes.Shape(content, 24);
        return content;
    }
}

/// <summary>
/// Banner videolari lokal keshda (%TEMP%\ClubPass\banners): asset id o'zgarmaydi, shuning uchun bir marta yuklanadi
/// va karusel qayta yaratilganda tarmoqqa chiqmaydi. Yuklanmasa — keyingi chaqiruvda qayta urinadi.
/// </summary>
internal static class BannerVideoCache
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(3) };
    private static readonly Dictionary<string, Task<string?>> Pending = [];

    /// <summary>UI oqimidan chaqiriladi; tayyor bo'lgach onReady o'sha oqimda</summary>
    public static async void Load(Uri uri, Action<Uri> onReady)
    {
        var key = uri.AbsoluteUri;
        if (!Pending.TryGetValue(key, out var task))
        {
            task = Download(uri);
            Pending[key] = task;
        }
        var path = await task;
        if (path is null)
        {
            Pending.Remove(key);
            return;
        }
        onReady(new Uri(path));
    }

    private static async Task<string?> Download(Uri uri)
    {
        try
        {
            var dir = Path.Combine(Path.GetTempPath(), "ClubPass", "banners");
            Directory.CreateDirectory(dir);
            var name = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(uri.AbsoluteUri)))[..32] + ".mp4";
            var path = Path.Combine(dir, name);
            if (File.Exists(path) && new FileInfo(path).Length > 0) return path;
            var tmp = path + "." + Guid.NewGuid().ToString("N") + ".part";
            using (var res = await Http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead))
            {
                res.EnsureSuccessStatusCode();
                await using var file = File.Create(tmp);
                await res.Content.CopyToAsync(file);
            }
            File.Move(tmp, path, overwrite: true);
            return path;
        }
        catch (Exception)
        {
            return null;
        }
    }
}
