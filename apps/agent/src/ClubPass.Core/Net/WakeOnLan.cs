using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace ClubPass.Core.Net;

/// <summary>
/// Wake-on-LAN: o'chiq kompyuterni tarmoqdagi "magic packet" bilan yoqish. Server bulutda bo'lgani
/// uchun paketni shu tarmoqdagi yoniq agent yuboradi (server `pc.wake` bilan buyuradi).
/// </summary>
public static class WakeOnLan
{
    /// <summary>"AA:BB:CC:DD:EE:FF" yoki "aa-bb-…" → 6 bayt; noto'g'ri bo'lsa null</summary>
    public static byte[]? ParseMac(string? mac)
    {
        if (string.IsNullOrWhiteSpace(mac)) return null;
        var parts = mac.Trim().Split(':', '-');
        if (parts.Length != 6) return null;
        var bytes = new byte[6];
        for (var i = 0; i < 6; i++)
        {
            if (parts[i].Length != 2 ||
                !byte.TryParse(parts[i], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out bytes[i]))
            {
                return null;
            }
        }
        return bytes;
    }

    /// <summary>Magic packet: 6 × 0xFF, keyin MAC 16 marta (102 bayt)</summary>
    public static byte[] BuildPacket(byte[] mac)
    {
        ArgumentNullException.ThrowIfNull(mac);
        if (mac.Length != 6) throw new ArgumentException("MAC 6 bayt bo'lishi kerak", nameof(mac));
        var packet = new byte[6 + 16 * 6];
        Array.Fill(packet, (byte)0xFF, 0, 6);
        for (var i = 0; i < 16; i++) Buffer.BlockCopy(mac, 0, packet, 6 + i * 6, 6);
        return packet;
    }

    /// <summary>Paketni barcha faol tarmoq kartalarining broadcast manziliga (UDP 9 va 7) yuboradi.</summary>
    public static async Task SendAsync(string mac, CancellationToken ct = default)
    {
        var bytes = ParseMac(mac) ?? throw new ArgumentException("MAC noto'g'ri: " + mac, nameof(mac));
        var packet = BuildPacket(bytes);
        var targets = BroadcastAddresses().Append(IPAddress.Broadcast).Distinct().ToList();
        using var udp = new UdpClient(AddressFamily.InterNetwork) { EnableBroadcast = true };
        foreach (var address in targets)
        {
            foreach (var port in new[] { 9, 7 })
            {
                await udp.SendAsync(packet, new IPEndPoint(address, port), ct).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Har bir faol IPv4 kartaning subnet broadcast manzili (masalan 192.168.1.255)</summary>
    private static IEnumerable<IPAddress> BroadcastAddresses()
    {
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up ||
                nic.NetworkInterfaceType == NetworkInterfaceType.Loopback)
            {
                continue;
            }
            foreach (var ua in nic.GetIPProperties().UnicastAddresses)
            {
                if (ua.Address.AddressFamily != AddressFamily.InterNetwork || ua.IPv4Mask is null) continue;
                var ip = ua.Address.GetAddressBytes();
                var mask = ua.IPv4Mask.GetAddressBytes();
                var broadcast = new byte[4];
                for (var i = 0; i < 4; i++) broadcast[i] = (byte)(ip[i] | ~mask[i]);
                yield return new IPAddress(broadcast);
            }
        }
    }

    /// <summary>
    /// Shu kompyuterning asosiy simli/simsiz kartasi MAC'i ("AA:BB:…"): faol, loopback/virtual emas,
    /// gateway'i bor karta; Ethernet ustun. Topilmasa null.
    /// </summary>
    public static string? LocalMac()
    {
        var best = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up &&
                        n.NetworkInterfaceType is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) &&
                        n.GetPhysicalAddress().GetAddressBytes().Length == 6 &&
                        n.GetIPProperties().GatewayAddresses.Count > 0)
            .OrderBy(n => n.NetworkInterfaceType == NetworkInterfaceType.Ethernet ? 0 : 1)
            .FirstOrDefault();
        return best is null ? null : FormatMac(best.GetPhysicalAddress().GetAddressBytes());
    }

    public static string FormatMac(byte[] mac) =>
        string.Join(':', mac.Select(b => b.ToString("X2", CultureInfo.InvariantCulture)));
}
