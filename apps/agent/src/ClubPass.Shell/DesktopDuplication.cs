using System.Windows.Media;
using System.Windows.Media.Imaging;
using Vortice.Direct3D;
using Vortice.Direct3D11;
using Vortice.DXGI;

namespace ClubPass.Shell;

/// <summary>
/// Asosiy monitorning hozirgi kadri — DXGI Desktop Duplication orqali. GDI BitBlt to'liq ekranli
/// (DirectX/flip) o'yinlarda oxirgi desktop kadrini (muzlagan rasm) qaytaradi; bu esa GPU chiqargan
/// haqiqiy kadrni oladi. Imkoni bo'lmasa (secure desktop, eski drayver, RDP) — null, GDI'ga qaytiladi.
/// </summary>
internal static class DesktopDuplication
{
    private const uint FrameTimeoutMs = 700;
    private const int Attempts = 4;
    private const int RetryDelayMs = 250;

    /// <summary>
    /// Kadr yoki null. To'liq ekranli o'yin ekran rejimini almashtirganda (masalan, CS 1.6 — 800×600)
    /// duplikatsiya bir muddat <c>DXGI_ERROR_ACCESS_LOST</c>/<c>E_ACCESSDENIED</c> qaytaradi — shuning
    /// uchun har urinishda qurilma va duplikatsiya qaytadan yaratiladi. Null bo'lsa <paramref name="error"/> — sabab.
    /// </summary>
    public static BitmapSource? TryCapture(out string? error)
    {
        error = null;
        for (var attempt = 0; attempt < Attempts; attempt++)
        {
            if (attempt > 0) Thread.Sleep(RetryDelayMs);
            try
            {
                var frame = Capture();
                if (frame is not null) return frame;
                error = "kadr yo'q";
            }
            catch (Exception e)
            {
                error = "0x" + e.HResult.ToString("X8", System.Globalization.CultureInfo.InvariantCulture);
            }
        }
        return null;
    }

    private static BitmapSource? Capture()
    {
        using var factory = DXGI.CreateDXGIFactory1<IDXGIFactory1>();
        for (uint a = 0; factory.EnumAdapters1(a, out var adapter).Success; a++)
        {
            using (adapter)
            {
                for (uint o = 0; adapter.EnumOutputs(o, out var output).Success; o++)
                {
                    using (output)
                    {
                        var desc = output.Description;
                        // Asosiy monitor — desktop koordinatalari (0,0) dan boshlanadi
                        if (!desc.AttachedToDesktop || desc.DesktopCoordinates.Left != 0 || desc.DesktopCoordinates.Top != 0) continue;
                        return CaptureOutput(adapter, output);
                    }
                }
            }
        }
        return null;
    }

    private static BitmapSource? CaptureOutput(IDXGIAdapter1 adapter, IDXGIOutput output)
    {
        D3D11.D3D11CreateDevice(adapter, DriverType.Unknown, DeviceCreationFlags.BgraSupport,
            [FeatureLevel.Level_11_0, FeatureLevel.Level_10_1, FeatureLevel.Level_10_0],
            out ID3D11Device? device, out ID3D11DeviceContext? context).CheckError();
        using (device)
        using (context)
        using (var output1 = output.QueryInterface<IDXGIOutput1>())
        using (var duplication = output1.DuplicateOutput(device))
        {
            // Birinchi kadr odatda darhol keladi; bo'sh (LastPresentTime=0) bo'lsa yana bir marta
            for (var attempt = 0; attempt < 3; attempt++)
            {
                var result = duplication.AcquireNextFrame(FrameTimeoutMs, out var info, out var resource);
                // Timeout — ekranda yangi kadr yo'q, yana kutamiz; boshqa xato — qaytadan yaratish uchun tashqariga
                if (result.Code == Vortice.DXGI.ResultCode.WaitTimeout.Code) continue;
                result.CheckError();
                try
                {
                    if (info.LastPresentTime == 0 && attempt < 2) continue;
                    using var texture = resource.QueryInterface<ID3D11Texture2D>();
                    return CopyToBitmap(device!, context!, texture);
                }
                finally
                {
                    resource.Dispose();
                    duplication.ReleaseFrame();
                }
            }
        }
        return null;
    }

    private static BitmapSource CopyToBitmap(ID3D11Device device, ID3D11DeviceContext context, ID3D11Texture2D texture)
    {
        var desc = texture.Description;
        desc.Usage = ResourceUsage.Staging;
        desc.BindFlags = BindFlags.None;
        desc.CPUAccessFlags = CpuAccessFlags.Read;
        desc.MiscFlags = ResourceOptionFlags.None;
        desc.MipLevels = 1;
        desc.ArraySize = 1;
        using var staging = device.CreateTexture2D(desc);
        context.CopyResource(staging, texture);
        var map = context.Map(staging, 0, MapMode.Read, Vortice.Direct3D11.MapFlags.None);
        try
        {
            var width = (int)desc.Width;
            var height = (int)desc.Height;
            var bitmap = BitmapSource.Create(width, height, 96, 96, PixelFormats.Bgr32, null,
                map.DataPointer, (int)map.RowPitch * height, (int)map.RowPitch);
            bitmap.Freeze();
            return bitmap;
        }
        finally
        {
            context.Unmap(staging, 0);
        }
    }
}
