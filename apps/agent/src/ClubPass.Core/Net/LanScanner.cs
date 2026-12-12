using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Text.RegularExpressions;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Net;

/// <summary>
/// Mahalliy tarmoq skaneri (`pc.lanScan`): asosiy kartaning /24 tarmog'idagi barcha manzillarga ping
/// yuboriladi (ARP jadvali to'lishi uchun), keyin `arp -a` o'qiladi va har bir qurilma nomi teskari DNS
/// bilan aniqlanadi. Admin panel shu ro'yxatdan agent o'rnatilmagan kompyuterlarni ko'radi.
/// </summary>
public static partial class LanScanner
{
    public const int MaxDevices = 1024;
    private const int MaxParallelPings = 64;
    private static readonly TimeSpan PingTimeout = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan DnsTimeout = TimeSpan.FromMilliseconds(500);

    /// <summary>Butun skanerlash ~20 s ichida tugaydi (har bosqichning o'z chegarasi bor).</summary>
    public static async Task<LanScanResultPayload> ScanAsync(string scanId, CancellationToken ct = default)
    {
        var net = PrimaryNetwork.Find();
        if (net is null) return new LanScanResultPayload(scanId, null, []);

        var (network, prefix) = ScanRange(net.Address, net.Mask);
        var hosts = Hosts(network, prefix).Where(ip => !ip.Equals(net.Address)).ToList();

        // 1) Ping: javob bermasa ham ARP so'rovi yuboriladi — jadval to'ladi
        using (var pingCts = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            pingCts.CancelAfter(TimeSpan.FromSeconds(10));
            await PingAllAsync(hosts, pingCts.Token).ConfigureAwait(false);
        }
        ct.ThrowIfCancellationRequested();

        // 2) ARP jadvali
        var arp = await ReadArpTableAsync(ct).ConfigureAwait(false);
        var entries = ParseArpTable(arp)
            .Where(e => InSubnet(e.Ip, network, prefix))
            .GroupBy(e => e.Ip)
            .Select(g => g.First())
            .ToList();
        // O'zimiz: macOS karta MAC'ini yashiradi — ARP jadvalidagi (permanent) yozuv ustun
        var selfArp = entries.Find(e => e.Ip.Equals(net.Address));
        entries.RemoveAll(e => e.Ip.Equals(net.Address));
        if ((selfArp?.Mac ?? net.Mac) is { } selfMac) entries.Insert(0, new ArpEntry(net.Address, selfMac));
        if (entries.Count > MaxDevices) entries = entries.Take(MaxDevices).ToList();

        // 3) Teskari DNS (parallel, har biri ~500 ms)
        var names = await Task.WhenAll(entries.Select(e => ReverseDnsAsync(e.Ip, ct))).ConfigureAwait(false);
        var devices = entries
            .Select((e, i) => new LanDevice(
                e.Ip.ToString(),
                e.Mac,
                i == 0 && e.Ip.Equals(net.Address)
                    ? DeviceInfoCollector.Clip(Environment.MachineName)
                    : names[i]))
            .ToList();
        return new LanScanResultPayload(scanId, $"{network}/{prefix}", devices);
    }

    /// <summary>
    /// Skanerlanadigan tarmoq: /24 yoki torroq bo'lsa — o'zi; kengroq bo'lsa (masalan /16) faqat
    /// IP joylashgan /24.
    /// </summary>
    public static (IPAddress Network, int Prefix) ScanRange(IPAddress ip, IPAddress mask)
    {
        ArgumentNullException.ThrowIfNull(ip);
        ArgumentNullException.ThrowIfNull(mask);
        var prefix = Math.Clamp(PrefixLength(mask), 24, 30);
        var bits = ToUInt(ip) & (uint.MaxValue << (32 - prefix));
        return (FromUInt(bits), prefix);
    }

    public static bool InSubnet(IPAddress ip, IPAddress network, int prefix)
    {
        ArgumentNullException.ThrowIfNull(ip);
        ArgumentNullException.ThrowIfNull(network);
        if (ip.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork) return false;
        var mask = uint.MaxValue << (32 - prefix);
        var value = ToUInt(ip);
        var net = ToUInt(network) & mask;
        var broadcast = net | ~mask;
        // Tarmoq va broadcast manzillari qurilma emas
        return (value & mask) == net && value != net && value != broadcast;
    }

    public sealed record ArpEntry(IPAddress Ip, string Mac);

    /// <summary>
    /// `arp -a` chiqishi. Windows: <c>  192.168.1.1   aa-bb-cc-dd-ee-ff   dynamic</c>;
    /// macOS/Linux: <c>? (192.168.1.1) at aa:bb:cc:d:e:f on en0 ...</c> (bosh nollar tushib qolishi mumkin).
    /// MAC "AA:BB:CC:DD:EE:FF" ko'rinishiga keltiriladi; broadcast, multicast va to'liqsiz yozuvlar tashlanadi.
    /// </summary>
    public static IReadOnlyList<ArpEntry> ParseArpTable(string output)
    {
        ArgumentNullException.ThrowIfNull(output);
        var result = new List<ArpEntry>();
        foreach (var raw in output.Split('\n'))
        {
            var line = raw.TrimEnd('\r');
            var m = WindowsLine().Match(line);
            if (!m.Success) m = UnixLine().Match(line);
            if (!m.Success) continue;
            if (!IPAddress.TryParse(m.Groups["ip"].Value, out var ip)) continue;
            var mac = NormalizeMac(m.Groups["mac"].Value);
            if (mac is null || !IsUnicastMac(mac)) continue;
            result.Add(new ArpEntry(ip, mac));
        }
        return result;
    }

    /// <summary>"a-b-c…" / "a:b:c…" (1–2 xonali) → "0A:0B:…"; noto'g'ri bo'lsa null</summary>
    public static string? NormalizeMac(string mac)
    {
        ArgumentNullException.ThrowIfNull(mac);
        var parts = mac.Split(':', '-');
        if (parts.Length != 6) return null;
        var bytes = new byte[6];
        for (var i = 0; i < 6; i++)
        {
            if (parts[i].Length is < 1 or > 2 ||
                !byte.TryParse(parts[i], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out bytes[i]))
            {
                return null;
            }
        }
        return WakeOnLan.FormatMac(bytes);
    }

    /// <summary>Broadcast (FF:…), multicast (birinchi bayt toq, masalan 01:00:5E) va nol MAC emas</summary>
    private static bool IsUnicastMac(string mac)
    {
        var first = byte.Parse(mac.AsSpan(0, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
        return (first & 1) == 0 && mac != "00:00:00:00:00:00";
    }

    private static async Task PingAllAsync(IReadOnlyList<IPAddress> hosts, CancellationToken ct)
    {
        using var gate = new SemaphoreSlim(MaxParallelPings);
        var tasks = hosts.Select(async ip =>
        {
            try
            {
                await gate.WaitAsync(ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            try
            {
                using var ping = new Ping();
                await ping.SendPingAsync(ip, PingTimeout, null, null, ct).ConfigureAwait(false);
            }
            catch (Exception e) when (e is PingException or OperationCanceledException or InvalidOperationException
                                          or PlatformNotSupportedException)
            {
                // javob yo'q — ARP baribir yangilanadi
            }
            finally
            {
                gate.Release();
            }
        });
        await Task.WhenAll(tasks).ConfigureAwait(false);
    }

    private static async Task<string> ReadArpTableAsync(CancellationToken ct)
    {
        // macOS/Linux'da -n: arp har bir manzil uchun DNS so'ramasin (sekin)
        var psi = new ProcessStartInfo("arp", OperatingSystem.IsWindows() ? "-a" : "-an")
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        using var process = Process.Start(psi) ?? throw new InvalidOperationException("arp ishga tushmadi");
        try
        {
            var output = await process.StandardOutput.ReadToEndAsync(timeout.Token).ConfigureAwait(false);
            await process.WaitForExitAsync(timeout.Token).ConfigureAwait(false);
            return output;
        }
        catch (OperationCanceledException)
        {
            try
            {
                process.Kill();
            }
            catch (InvalidOperationException)
            {
            }
            throw;
        }
    }

    private static async Task<string?> ReverseDnsAsync(IPAddress ip, CancellationToken ct)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(DnsTimeout);
            var lookup = Dns.GetHostEntryAsync(ip.ToString(), timeout.Token);
            var done = await Task.WhenAny(lookup, Task.Delay(DnsTimeout, ct)).ConfigureAwait(false);
            if (done != lookup) return null;
            var name = (await lookup.ConfigureAwait(false)).HostName;
            return string.IsNullOrWhiteSpace(name) || name == ip.ToString() ? null : DeviceInfoCollector.Clip(name);
        }
        catch (Exception e) when (e is System.Net.Sockets.SocketException or OperationCanceledException or ArgumentException)
        {
            return null;
        }
    }

    internal static IEnumerable<IPAddress> Hosts(IPAddress network, int prefix)
    {
        var start = ToUInt(network);
        var count = 1u << (32 - prefix);
        for (var i = 1u; i < count - 1; i++) yield return FromUInt(start + i);
    }

    private static int PrefixLength(IPAddress mask)
    {
        var bits = ToUInt(mask);
        var n = 0;
        while (n < 32 && (bits & (1u << (31 - n))) != 0) n++;
        return n;
    }

    private static uint ToUInt(IPAddress ip)
    {
        var b = ip.GetAddressBytes();
        return ((uint)b[0] << 24) | ((uint)b[1] << 16) | ((uint)b[2] << 8) | b[3];
    }

    private static IPAddress FromUInt(uint v) =>
        new([(byte)(v >> 24), (byte)(v >> 16), (byte)(v >> 8), (byte)v]);

    // Turi ustuni (dynamic/динамический) tekshirilmaydi: rus/o'zbek Windows'da u OEM kodirovkada keladi va
    // "�" bo'lib o'qiladi — talab qilinsa barcha qurilmalar tashlab yuboriladi
    [GeneratedRegex(@"^\s*(?<ip>\d{1,3}(?:\.\d{1,3}){3})\s+(?<mac>[0-9A-Fa-f]{2}(?:-[0-9A-Fa-f]{2}){5})(?:\s|$)")]
    private static partial Regex WindowsLine();

    [GeneratedRegex(@"\((?<ip>\d{1,3}(?:\.\d{1,3}){3})\)\s+at\s+(?<mac>[0-9A-Fa-f]{1,2}(?::[0-9A-Fa-f]{1,2}){5})\b")]
    private static partial Regex UnixLine();
}
