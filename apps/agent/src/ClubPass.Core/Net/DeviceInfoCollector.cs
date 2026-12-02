using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Net;

/// <summary>Asosiy tarmoq kartasi: IPv4 default gateway'i bor faol karta (Ethernet → Wi-Fi → boshqa).</summary>
public sealed record PrimaryNetwork(NetworkInterface Nic, IPAddress Address, IPAddress Mask)
{
    /// <summary>Topilmasa null</summary>
    public static PrimaryNetwork? Find()
    {
        var candidates = new List<PrimaryNetwork>();
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            try
            {
                if (nic.OperationalStatus != OperationalStatus.Up ||
                    nic.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel)
                {
                    continue;
                }
                var props = nic.GetIPProperties();
                var hasGateway = props.GatewayAddresses.Any(g =>
                    g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any));
                if (!hasGateway) continue;
                var ua = props.UnicastAddresses.FirstOrDefault(a =>
                    a.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a.Address));
                if (ua is null) continue;
                candidates.Add(new PrimaryNetwork(nic, ua.Address, ua.IPv4Mask ?? IPAddress.Parse("255.255.255.0")));
            }
            catch (NetworkInformationException)
            {
                // karta ma'lumoti o'qilmadi — o'tkazib yuboriladi
            }
            catch (PlatformNotSupportedException)
            {
            }
        }
        return candidates.OrderBy(c => TypeRank(c.Nic.NetworkInterfaceType)).FirstOrDefault();
    }

    public string ConnectionType => Nic.NetworkInterfaceType switch
    {
        NetworkInterfaceType.Ethernet or NetworkInterfaceType.Ethernet3Megabit or NetworkInterfaceType.FastEthernetT
            or NetworkInterfaceType.FastEthernetFx or NetworkInterfaceType.GigabitEthernet => Protocol.NetConnectionType.Ethernet,
        NetworkInterfaceType.Wireless80211 => Protocol.NetConnectionType.Wifi,
        _ => Protocol.NetConnectionType.Other,
    };

    /// <summary>"AA:BB:CC:DD:EE:FF"; MAC 6 bayt bo'lmasa null</summary>
    public string? Mac
    {
        get
        {
            var bytes = Nic.GetPhysicalAddress().GetAddressBytes();
            // macOS ilovalarga haqiqiy MAC o'rniga 02:00:00:00:00:00 qaytaradi
            var known = bytes.Length == 6 && bytes.Any(b => b != 0) && !(bytes[0] == 2 && bytes.Skip(1).All(b => b == 0));
            return known ? WakeOnLan.FormatMac(bytes) : null;
        }
    }

    /// <summary>Mbit/s; noma'lum bo'lsa null</summary>
    public int? LinkSpeedMbps
    {
        get
        {
            try
            {
                var speed = Nic.Speed;
                return speed > 0 ? (int)Math.Min(speed / 1_000_000, 400_000) : null;
            }
            catch (Exception e) when (e is NetworkInformationException or PlatformNotSupportedException)
            {
                return null;
            }
        }
    }

    private static int TypeRank(NetworkInterfaceType t) => t switch
    {
        NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet or NetworkInterfaceType.FastEthernetT
            or NetworkInterfaceType.FastEthernetFx or NetworkInterfaceType.Ethernet3Megabit => 0,
        NetworkInterfaceType.Wireless80211 => 1,
        _ => 2,
    };
}

/// <summary>
/// Kompyuter ma'lumoti (platformadan mustaqil qism): nom, tarmoq, OS, RAM, tizim diski. Protsessor va
/// videokarta nomini Windows xizmati qo'shadi (<c>with { Cpu, Gpu }</c>).
/// </summary>
public static class DeviceInfoCollector
{
    private const double Gb = 1024d * 1024 * 1024;

    public static DeviceInfo Collect(string? agentVersion = null)
    {
        PrimaryNetwork? net = null;
        try
        {
            net = PrimaryNetwork.Find();
        }
        catch (NetworkInformationException)
        {
        }
        return new DeviceInfo
        {
            Hostname = Clip(Environment.MachineName) ?? "PC",
            MacAddress = net?.Mac,
            LocalIp = net?.Address.ToString(),
            ConnectionType = net?.ConnectionType ?? NetConnectionType.Unknown,
            LinkSpeedMbps = net?.LinkSpeedMbps,
            OsVersion = Clip(RuntimeInformation.OSDescription),
            RamGb = RamGb(),
            DiskGb = SystemDiskGb(),
            AgentVersion = Clip(agentVersion, 32),
        };
    }

    /// <summary>Server sxemasi chegarasi (128 belgi); bo'sh bo'lsa null</summary>
    public static string? Clip(string? value, int max = 128)
    {
        var v = value?.Trim();
        if (string.IsNullOrEmpty(v)) return null;
        return v.Length <= max ? v : v[..max];
    }

    private static double? RamGb()
    {
        var bytes = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;
        return bytes > 0 ? Math.Round(bytes / Gb, 1) : null;
    }

    private static double? SystemDiskGb()
    {
        try
        {
            var root = OperatingSystem.IsWindows()
                ? Path.GetPathRoot(Environment.SystemDirectory)
                : "/";
            if (string.IsNullOrEmpty(root)) return null;
            var drive = new DriveInfo(root);
            return drive.IsReady && drive.TotalSize > 0 ? Math.Round(drive.TotalSize / Gb) : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return null;
        }
    }
}
