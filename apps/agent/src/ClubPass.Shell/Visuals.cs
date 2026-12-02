using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using QRCoder;

namespace ClubPass.Shell;

/// <summary>
/// Ekran foni: admin paneldagi tayyor fonlar (neon, aurora, midnight, sunset, grid), yuklangan rasm
/// (`asset:&lt;uuid&gt;` → server/assets/…) yoki https havola. Noma'lum qiymat — neon.
/// </summary>
internal static class Backgrounds
{
    private static readonly Color Base = Color.FromRgb(0x05, 0x06, 0x0A);

    public static Brush Create(string? value, string? serverUrl)
    {
        var image = ImageUri(value, serverUrl);
        if (image is not null)
        {
            try
            {
                var bitmap = new BitmapImage();
                bitmap.BeginInit();
                bitmap.UriSource = image;
                bitmap.CacheOption = BitmapCacheOption.OnLoad;
                bitmap.EndInit();
                // Matn o'qilishi uchun rasm ustidan qorong'i qatlam
                var group = new DrawingGroup();
                group.Children.Add(new ImageDrawing(bitmap, new Rect(0, 0, 1920, 1080)));
                group.Children.Add(new GeometryDrawing(
                    new SolidColorBrush(Color.FromArgb(0x8C, 0, 0, 0)), null, new RectangleGeometry(new Rect(0, 0, 1920, 1080))));
                return new DrawingBrush(group) { Stretch = Stretch.UniformToFill };
            }
            catch (Exception)
            {
                // rasm yuklanmasa — standart fon
            }
        }
        return value switch
        {
            "aurora" => Layered(Color.FromRgb(0x0B, 0x10, 0x20),
                (0.1, 0.2, 0.55, Color.FromArgb(0x8C, 0x63, 0x66, 0xF1)),
                (0.9, 0.15, 0.5, Color.FromArgb(0x73, 0xEC, 0x48, 0x99)),
                (0.6, 1.0, 0.6, Color.FromArgb(0x73, 0x14, 0xB8, 0xA6))),
            "midnight" => Layered(Color.FromRgb(0x05, 0x08, 0x12),
                (0.5, 0.0, 0.7, Color.FromArgb(0x47, 0x3B, 0x82, 0xF6))),
            "sunset" => Layered(Color.FromRgb(0x14, 0x08, 0x12),
                (0.2, 0.15, 0.55, Color.FromArgb(0x73, 0xF9, 0x73, 0x16)),
                (0.85, 0.85, 0.5, Color.FromArgb(0x73, 0xE1, 0x1D, 0x48))),
            "grid" => Grid(),
            _ => Layered(Base,
                (0.5, 0.55, 0.45, Color.FromArgb(0x29, 0x22, 0xD3, 0xEE)),
                (0.88, 0.08, 0.35, Color.FromArgb(0x38, 0xD9, 0x46, 0xEF)),
                (0.08, 0.95, 0.3, Color.FromArgb(0x1F, 0x22, 0xD3, 0xEE))),
        };
    }

    /// <summary>Yuklangan rasm yoki https havola manzili; tayyor fon bo'lsa null</summary>
    public static Uri? ImageUri(string? value, string? serverUrl)
    {
        if (value is null) return null;
        if (value.StartsWith("asset:", StringComparison.Ordinal) && serverUrl is not null &&
            Guid.TryParse(value.AsSpan(6), out var id))
        {
            return new Uri(serverUrl.TrimEnd('/') + "/assets/" + id.ToString("D"));
        }
        return value.StartsWith("https://", StringComparison.Ordinal) && Uri.TryCreate(value, UriKind.Absolute, out var https)
            ? https
            : null;
    }

    /// <summary>Asos rang ustiga bir nechta radial "yorug'lik" (x, y, radius — 0..1)</summary>
    private static DrawingBrush Layered(Color baseColor, params (double X, double Y, double R, Color C)[] glows)
    {
        var group = new DrawingGroup();
        var full = new RectangleGeometry(new Rect(0, 0, 1, 1));
        group.Children.Add(new GeometryDrawing(new SolidColorBrush(baseColor), null, full));
        foreach (var (x, y, r, c) in glows)
        {
            var brush = new RadialGradientBrush(c, Color.FromArgb(0, c.R, c.G, c.B))
            {
                Center = new Point(x, y),
                GradientOrigin = new Point(x, y),
                RadiusX = r,
                RadiusY = r,
            };
            group.Children.Add(new GeometryDrawing(brush, null, full));
        }
        group.Freeze();
        return new DrawingBrush(group) { Stretch = Stretch.Fill };
    }

    private static DrawingBrush Grid()
    {
        var group = new DrawingGroup();
        group.Children.Add(Layered(Color.FromRgb(0x0D, 0x0D, 0x10),
            (0.5, 0.5, 0.5, Color.FromArgb(0x1F, 0xF9, 0x73, 0x16))).Drawing);
        var line = new Pen(new SolidColorBrush(Color.FromArgb(0x0A, 0xFF, 0xFF, 0xFF)), 0.001);
        for (var i = 1; i < 48; i++)
        {
            var v = i / 48.0;
            group.Children.Add(new GeometryDrawing(null, line, new LineGeometry(new Point(v, 0), new Point(v, 1))));
            group.Children.Add(new GeometryDrawing(null, line, new LineGeometry(new Point(0, v), new Point(1, v))));
        }
        group.Freeze();
        return new DrawingBrush(group) { Stretch = Stretch.Fill };
    }
}

internal static class QrImages
{
    public static BitmapImage Render(string url)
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
}

/// <summary>
/// Chap tepadagi internet holati: serverga ping (3 marta o'rtacha `/health`) va 512 KB yuklab olish
/// tezligi (`/agent/speedtest`) — har 30 soniyada.
/// </summary>
internal sealed class NetMonitor : IDisposable
{
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(15) };
    private readonly CancellationTokenSource _cts = new();
    private string? _serverUrl;

    public int? PingMs { get; private set; }
    public double? Mbps { get; private set; }
    public bool Online { get; private set; } = true;

    public event Action? Updated;

    public void Start(string? serverUrl)
    {
        if (serverUrl is null || serverUrl == _serverUrl) return;
        var first = _serverUrl is null;
        _serverUrl = serverUrl.TrimEnd('/');
        if (first) _ = LoopAsync(_cts.Token);
    }

    private async Task LoopAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        do
        {
            await MeasureAsync(ct).ConfigureAwait(false);
            Updated?.Invoke();
        }
        while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false));
    }

    private async Task MeasureAsync(CancellationToken ct)
    {
        var url = _serverUrl;
        if (url is null) return;
        try
        {
            var pings = new List<long>();
            for (var i = 0; i < 3; i++)
            {
                var sw = Stopwatch.StartNew();
                using var r = await _http.GetAsync(new Uri(url + "/health"), ct).ConfigureAwait(false);
                pings.Add(sw.ElapsedMilliseconds);
            }
            var dl = Stopwatch.StartNew();
            var bytes = await _http.GetByteArrayAsync(new Uri(url + "/agent/speedtest"), ct).ConfigureAwait(false);
            var seconds = Math.Max(dl.Elapsed.TotalSeconds, 0.001);
            PingMs = (int)pings.Average();
            Mbps = Math.Round(bytes.Length * 8 / seconds / 1_000_000, 1);
            Online = true;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception)
        {
            Online = false;
            PingMs = null;
            Mbps = null;
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        _cts.Dispose();
        _http.Dispose();
    }
}
