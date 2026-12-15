using System.Diagnostics;
using System.IO;
using Microsoft.Win32;

namespace ClubPass.Shell;

/// <summary>
/// Videokarta sozlamalari (NVIDIA Control Panel / NVIDIA App / AMD Software) — panel tepasidagi tugma.
/// Ishlab chiqaruvchi drayver yozuvidan (Display class, ProviderName) aniqlanadi; dastur topilmasa
/// tugma ko'rinmaydi. Ikkalasi ham o'rnatilgan bo'lsa ikkala tugma chiqadi.
/// </summary>
internal static class GpuPanel
{
    public enum Vendor { None, Nvidia, Amd }

    private const string DisplayClass = @"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
    private const string NvidiaUwp = @"shell:AppsFolder\NVIDIACorp.NVIDIAControlPanel_56jk76mfktdky!NVIDIACorp.NVIDIAControlPanel";

    private static IReadOnlyList<(Vendor Vendor, string Target)>? _cached;

    /// <summary>
    /// Kompyuterdagi videokarta sozlamalari dasturlari (bir marta aniqlanadi). Drayver yozuvidagi
    /// brend birinchi; drayver aniqlanmasa ham o'rnatilgan NVIDIA / AMD dasturi bo'lsa qo'shiladi.
    /// </summary>
    public static IReadOnlyList<(Vendor Vendor, string Target)> Available()
    {
        if (_cached is { } c) return c;
        var list = new List<(Vendor, string)>();
        var vendor = DetectVendor();
        var nvidia = FindNvidia(vendor == Vendor.Nvidia);
        var amd = FindAmd();
        if (vendor == Vendor.Amd && amd is not null) list.Add((Vendor.Amd, amd));
        if (nvidia is not null) list.Add((Vendor.Nvidia, nvidia));
        if (vendor != Vendor.Amd && amd is not null) list.Add((Vendor.Amd, amd));
        _cached = list;
        return list;
    }

    public static bool Open(string target)
    {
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

    /// <param name="driverFound">NVIDIA drayveri bor — exe topilmasa Store ilovasiga qaytadi</param>
    private static string? FindNvidia(bool driverFound)
    {
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string[] exes =
        {
            Path.Combine(pf, @"NVIDIA Corporation\Control Panel Client\nvcplui.exe"),
            Path.Combine(pf, @"NVIDIA Corporation\NVIDIA App\CEF\NVIDIA App.exe"),
        };
        foreach (var e in exes) if (File.Exists(e)) return e;
        // DCH drayverlarda Control Panel — Microsoft Store ilovasi (o'rnatilgan bo'lsa ishlaydi)
        return driverFound ? NvidiaUwp : null;
    }

    private static string? FindAmd()
    {
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string[] exes =
        {
            Path.Combine(pf, @"AMD\CNext\CNext\RadeonSoftware.exe"),
            Path.Combine(pf, @"AMD\CNext\CNext\AMDRSServ.exe"),
            Path.Combine(pf, @"AMD\CIM\Bin64\RadeonSettings.exe"),
        };
        foreach (var e in exes) if (File.Exists(e)) return e;
        return null;
    }
}
