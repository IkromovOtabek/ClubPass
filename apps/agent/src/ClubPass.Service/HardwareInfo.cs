using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
using Microsoft.Win32;

namespace ClubPass.Service;

/// <summary>
/// `agent.info` uchun to'liq kompyuter ma'lumoti: umumiy qism (<see cref="DeviceInfoCollector"/>) +
/// protsessor va videokarta nomi registry'dan (WMI/qo'shimcha paket kerak emas).
/// </summary>
internal sealed class HardwareInfo(ILogger<HardwareInfo> log)
{
    /// <summary>Display adapterlar klassi (GUID_DEVCLASS_DISPLAY)</summary>
    private const string DisplayClassKey = @"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";

    private static readonly string Version =
        typeof(HardwareInfo).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";

    private string? _cpu;
    private string? _gpu;
    private bool _hardwareRead;

    public DeviceInfo Collect()
    {
        if (!_hardwareRead)
        {
            _cpu = Safe(ReadCpu);
            _gpu = Safe(ReadGpu);
            _hardwareRead = true;
        }
        return DeviceInfoCollector.Collect(Version) with { Cpu = _cpu, Gpu = _gpu };
    }

    private string? Safe(Func<string?> read)
    {
        try
        {
            return DeviceInfoCollector.Clip(read());
        }
        catch (Exception e)
        {
            log.LogWarning("Apparat ma'lumoti o'qilmadi: {Message}", e.Message);
            return null;
        }
    }

    private static string? ReadCpu()
    {
        using var key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
        return (key?.GetValue("ProcessorNameString") as string)?.Trim();
    }

    /// <summary>Birinchi haqiqiy videokarta (Microsoft Basic Display / Remote adapterlar emas)</summary>
    private static string? ReadGpu()
    {
        using var cls = Registry.LocalMachine.OpenSubKey(DisplayClassKey);
        if (cls is null) return null;
        string? fallback = null;
        foreach (var name in cls.GetSubKeyNames().Where(n => n.Length == 4 && n.All(char.IsAsciiDigit)).Order(StringComparer.Ordinal))
        {
            using var sub = cls.OpenSubKey(name);
            if (sub?.GetValue("DriverDesc") is not string desc || string.IsNullOrWhiteSpace(desc)) continue;
            if (desc.Contains("Microsoft", StringComparison.OrdinalIgnoreCase))
            {
                fallback ??= desc;
                continue;
            }
            return desc.Trim();
        }
        return fallback?.Trim();
    }
}
