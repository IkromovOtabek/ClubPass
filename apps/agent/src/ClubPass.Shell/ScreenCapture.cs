using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using ClubPass.Core.Ipc;
using ClubPass.Core.Protocol;

namespace ClubPass.Shell;

/// <summary>
/// Asosiy monitor ekranini JPEG qilib oladi (admin so'rovi bilan, faqat xotirada). Hajm IPC chegarasiga
/// (<see cref="ShellIpc.MaxScreenshotBase64"/>) sig'maguncha avval sifat, keyin o'lcham kamaytiriladi.
/// Kadr <see cref="DesktopDuplication"/> (to'liq ekranli o'yinlar ham), bo'lmasa GDI BitBlt bilan olinadi.
/// Foydalanuvchi sessiyasida ishlaydi — SYSTEM xizmati (session 0) mijoz ekranini ko'ra olmaydi.
/// </summary>
internal static partial class ScreenCapture
{
    private const int SmCxScreen = 0;
    private const int SmCyScreen = 1;
    private const int SrcCopy = 0x00CC0020;
    private const int CaptureBlt = 0x40000000;

    private static readonly (int MaxWidth, int Quality)[] Steps =
    [
        (1600, 70), (1280, 60), (1280, 45), (960, 45), (800, 35), (640, 30),
    ];

    public static ScreenshotResultData Capture(string requestId)
    {
        try
        {
            // Avval GPU kadri (o'yin HUD'i bilan), bo'lmasa GDI — u OpenGL/DirectX o'yinlarda chala yoki eski kadr berishi mumkin
            var source = DesktopDuplication.TryCapture(out var gpuError);
            var method = ScreenshotMethod.Gpu;
            if (source is null)
            {
                source = CaptureScreen();
                method = ScreenshotMethod.Gdi;
            }
            foreach (var (maxWidth, quality) in Steps)
            {
                var image = Encode(source, maxWidth, quality, out var w, out var h);
                if (image.Length <= ShellIpc.MaxScreenshotBase64)
                    return new ScreenshotResultData(requestId, image, w, h, null, method,
                        method == ScreenshotMethod.Gdi ? gpuError : null);
            }
            return new ScreenshotResultData(requestId, null, null, null, "Rasm juda katta");
        }
        catch (Exception e)
        {
            return new ScreenshotResultData(requestId, null, null, null, "Ekran olinmadi: " + e.Message);
        }
    }

    private static BitmapSource CaptureScreen()
    {
        var width = GetSystemMetrics(SmCxScreen);
        var height = GetSystemMetrics(SmCyScreen);
        var screenDc = GetDC(IntPtr.Zero);
        var memDc = CreateCompatibleDC(screenDc);
        var bitmap = CreateCompatibleBitmap(screenDc, width, height);
        var old = SelectObject(memDc, bitmap);
        try
        {
            if (!BitBlt(memDc, 0, 0, width, height, screenDc, 0, 0, SrcCopy | CaptureBlt))
                throw new InvalidOperationException("BitBlt " + Marshal.GetLastPInvokeError());
            var source = Imaging.CreateBitmapSourceFromHBitmap(
                bitmap, IntPtr.Zero, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
            source.Freeze();
            return source;
        }
        finally
        {
            SelectObject(memDc, old);
            DeleteObject(bitmap);
            DeleteDC(memDc);
            _ = ReleaseDC(IntPtr.Zero, screenDc);
        }
    }

    private static string Encode(BitmapSource source, int maxWidth, int quality, out int width, out int height)
    {
        BitmapSource frame = source;
        if (source.PixelWidth > maxWidth)
        {
            var scale = (double)maxWidth / source.PixelWidth;
            frame = new TransformedBitmap(source, new ScaleTransform(scale, scale));
        }
        width = frame.PixelWidth;
        height = frame.PixelHeight;
        var encoder = new JpegBitmapEncoder { QualityLevel = quality };
        encoder.Frames.Add(BitmapFrame.Create(frame));
        using var ms = new MemoryStream();
        encoder.Save(ms);
        return Convert.ToBase64String(ms.GetBuffer(), 0, (int)ms.Length);
    }

    [LibraryImport("user32.dll")]
    private static partial int GetSystemMetrics(int index);

    [LibraryImport("user32.dll")]
    private static partial IntPtr GetDC(IntPtr hwnd);

    [LibraryImport("user32.dll")]
    private static partial int ReleaseDC(IntPtr hwnd, IntPtr hdc);

    [LibraryImport("gdi32.dll")]
    private static partial IntPtr CreateCompatibleDC(IntPtr hdc);

    [LibraryImport("gdi32.dll")]
    private static partial IntPtr CreateCompatibleBitmap(IntPtr hdc, int width, int height);

    [LibraryImport("gdi32.dll")]
    private static partial IntPtr SelectObject(IntPtr hdc, IntPtr obj);

    [LibraryImport("gdi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool BitBlt(IntPtr dest, int x, int y, int w, int h, IntPtr src, int sx, int sy, int rop);

    [LibraryImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool DeleteObject(IntPtr obj);

    [LibraryImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool DeleteDC(IntPtr hdc);
}
