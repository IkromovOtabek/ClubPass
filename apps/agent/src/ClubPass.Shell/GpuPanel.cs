using System.Diagnostics;
using System.IO;
using Microsoft.Win32;

namespace ClubPass.Shell;

/// <summary>
/// Videokarta sozlamalari (NVIDIA Control Panel / NVIDIA App / AMD Software) — panel tepasidagi tugma.
/// Ishlab chiqaruvchi drayver yozuvidan (Display class, ProviderName) aniqlanadi; dastur topilmasa
/// tugma ko'rinmaydi.
/// </summary>
internal static class GpuPanel
{
    public enum Vendor { None, Nvidia, Amd }

    private const string DisplayClass = @"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
    private const string NvidiaUwp = @"shell:AppsFolder\NVIDIACorp.NVIDIAControlPanel_56jk76mfktdky!NVIDIACorp.NVIDIAControlPanel";

    private static (Vendor Vendor, string? Target)? _cached;

    /// <summary>Kompyuterdagi videokarta va uning sozlamalar dasturi (bir marta aniqlanadi)</summary>
    public static (Vendor Vendor, string? Target) Detect()
    {
        if (_cached is { } c) return c;
        var vendor = DetectVendor();
        var result = (vendor, vendor switch
        {
            Vendor.Nvidia => FindNvidia(),
            Vendor.Amd => FindAmd(),
            _ => null,
        });
        if (result.Item2 is null) result = (Vendor.None, null);
        _cached = result;
        return result;
    }

    public static bool Open()
    {
        var (_, target) = Detect();
        if (target is null) return false;
        try
        {
            using var p = Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static Vendor DetectVendor()
    {
        try
        {
            using var cls = Registry.LocalMachine.OpenSubKey(DisplayClass);
            if (cls is null) return Vendor.None;
            var amd = false;
            foreach (var sub in cls.GetSubKeyNames())
            {
                if (sub.Length != 4 || !char.IsDigit(sub[0])) continue;
                using var k = cls.OpenSubKey(sub);
                var text = ((k?.GetValue("ProviderName") as string) ?? "") + " " + ((k?.GetValue("DriverDesc") as string) ?? "");
                // Diskret NVIDIA ustun (noutbukda Intel/AMD integratsiyalashgani bilan birga bo'lishi mumkin)
                if (text.Contains("NVIDIA", StringComparison.OrdinalIgnoreCase)) return Vendor.Nvidia;
                if (text.Contains("Advanced Micro Devices", StringComparison.OrdinalIgnoreCase) ||
                    text.Contains("AMD", StringComparison.Ordinal) || text.Contains("Radeon", StringComparison.OrdinalIgnoreCase))
                    amd = true;
            }
            return amd ? Vendor.Amd : Vendor.None;
        }
        catch (Exception)
        {
            return Vendor.None;
        }
    }

    private static string? FindNvidia()
    {
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string[] exes =
        {
            Path.Combine(pf, @"NVIDIA Corporation\Control Panel Client\nvcplui.exe"),
            Path.Combine(pf, @"NVIDIA Corporation\NVIDIA App\CEF\NVIDIA App.exe"),
        };
        foreach (var e in exes) if (File.Exists(e)) return e;
        // DCH drayverlarda Control Panel — Microsoft Store ilovasi (o'rnatilgan bo'lsa ishlaydi)
        return NvidiaUwp;
    }

    private static string? FindAmd()
    {
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string[] exes =
        {
            Path.Combine(pf, @"AMD\CNext\CNext\RadeonSoftware.exe"),
            Path.Combine(pf, @"AMD\CNext\CNext\AMDRSServ.exe"),
        };
        foreach (var e in exes) if (File.Exists(e)) return e;
        return null;
    }
}
