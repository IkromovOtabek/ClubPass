using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace ClubPass.Server;

internal sealed record LanCandidate(string Ip, bool HasGateway, bool Ethernet, bool Virtual);

/// <summary>Klub kompyuterlari ulanadigan lokal IP</summary>
internal static class LanAddress
{
    private static readonly string[] VirtualNames = ["virtual", "vmware", "hyper-v", "vethernet", "wsl", "docker", "vpn", "tap", "tunnel", "bluetooth"];

    public static string? Detect() => Pick(Candidates());

    /// <summary>
    /// Haqiqiy karta virtualdan, shlyuzi bori yo'g'idan, kabel Wi-Fi'dan ustun. Internetsiz klubda shlyuz
    /// bo'lmasligi mumkin, shuning uchun u shart emas.
    /// </summary>
    public static string? Pick(IEnumerable<LanCandidate> candidates) => candidates
        .Where(c => IsPrivate(c.Ip))
        .OrderBy(c => c.Virtual)
        .ThenByDescending(c => c.HasGateway)
        .ThenByDescending(c => c.Ethernet)
        .ThenBy(c => c.Ip, StringComparer.Ordinal)
        .FirstOrDefault()?.Ip;

    public static bool IsPrivate(string ip)
    {
        if (!IPAddress.TryParse(ip, out var a) || a.AddressFamily != AddressFamily.InterNetwork) return false;
        var b = a.GetAddressBytes();
        return b[0] == 10 || (b[0] == 172 && b[1] is >= 16 and <= 31) || (b[0] == 192 && b[1] == 168);
    }

    private static IEnumerable<LanCandidate> Candidates()
    {
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up) continue;
            if (nic.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
            var props = nic.GetIPProperties();
            var name = (nic.Name + " " + nic.Description).ToLowerInvariant();
            foreach (var a in props.UnicastAddresses.Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork))
            {
                yield return new LanCandidate(
                    a.Address.ToString(),
                    props.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any)),
                    nic.NetworkInterfaceType == NetworkInterfaceType.Ethernet,
                    VirtualNames.Any(v => name.Contains(v, StringComparison.Ordinal)));
            }
        }
    }
}
