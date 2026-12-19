using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Cameras;

/// <summary>
/// Klub tarmog'idagi kameralarni topish (~4 s):
///  1) ONVIF WS-Discovery (multicast 239.255.255.250:3702) — nomi va modeli bilan;
///  2) SADP (Hikvision/EZVIZ, multicast 239.255.255.250:37020) — seriya raqami va MAC bilan;
///  3) RTSP portini (554) skanerlash — ONVIF o'chirilgan kameralar/NVR'lar ham topiladi.
/// </summary>
public static partial class CameraDiscovery
{
    private static readonly IPEndPoint WsDiscovery = new(IPAddress.Parse("239.255.255.250"), 3702);
    private static readonly TimeSpan OnvifWait = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan PortTimeout = TimeSpan.FromMilliseconds(400);
    private const int MaxParallel = 64;
    private const int RtspPort = 554;
    private const int SadpPort = 37020;

    public static async Task<IReadOnlyList<DiscoveredCamera>> DiscoverAsync(CancellationToken ct)
    {
        var net = PrimaryNetwork.Find();
        var onvif = OnvifAsync(net?.Address, ct);
        var sadp = SadpAsync(net?.Address, ct);
        var rtsp = net is null ? Task.FromResult<IReadOnlyList<string>>([]) : RtspPortScanAsync(net.Address, net.Mask, ct);
        await Task.WhenAll(onvif, sadp, rtsp).ConfigureAwait(false);
        return Merge(onvif.Result, sadp.Result, rtsp.Result);
    }

    /// <summary>Bir IP bo'yicha birlashtirish: nom ONVIF'dan, seriya/MAC SADP'dan</summary>
    internal static IReadOnlyList<DiscoveredCamera> Merge(
        IReadOnlyList<DiscoveredCamera> onvif,
        IReadOnlyList<DiscoveredCamera> sadp,
        IReadOnlyList<string> rtsp)
    {
        var byIp = new Dictionary<string, DiscoveredCamera>();
        foreach (var d in onvif) byIp.TryAdd(d.Ip, d);
        foreach (var d in sadp)
        {
            byIp[d.Ip] = byIp.TryGetValue(d.Ip, out var o)
                ? o with { Name = o.Name ?? d.Name, Hardware = o.Hardware ?? d.Hardware, Serial = d.Serial, Mac = d.Mac }
                : d;
        }
        foreach (var ip in rtsp) byIp.TryAdd(ip, new DiscoveredCamera(ip, RtspPort));
        // ONVIF topgan kameraning RTSP porti 554 ochiq bo'lsa — o'sha port
        var open = rtsp.ToHashSet();
        return byIp.Values
            .Select(d => d with { Port = open.Contains(d.Ip) ? RtspPort : d.Port })
            .OrderBy(d => IpKey(d.Ip))
            .ToList();
    }

    private static uint IpKey(string ip) =>
        IPAddress.TryParse(ip, out var a) && a.AddressFamily == AddressFamily.InterNetwork
            ? (uint)IPAddress.NetworkToHostOrder(BitConverter.ToInt32(a.GetAddressBytes(), 0))
            : uint.MaxValue;

    // --- ONVIF ---

    private static async Task<IReadOnlyList<DiscoveredCamera>> OnvifAsync(IPAddress? local, CancellationToken ct)
    {
        var found = new Dictionary<string, DiscoveredCamera>();
        try
        {
            using var udp = new UdpClient(new IPEndPoint(local ?? IPAddress.Any, 0));
            udp.Client.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastTimeToLive, 2);
            if (local is not null)
                udp.Client.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastInterface, local.GetAddressBytes());
            var probe = Encoding.UTF8.GetBytes(ProbeMessage(Guid.NewGuid()));
            // UDP yo'qolishi mumkin — ikki marta yuboriladi
            await udp.SendAsync(probe, WsDiscovery, ct).ConfigureAwait(false);
            await Task.Delay(150, ct).ConfigureAwait(false);
            await udp.SendAsync(probe, WsDiscovery, ct).ConfigureAwait(false);

            using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
            wait.CancelAfter(OnvifWait);
            while (!wait.IsCancellationRequested)
            {
                UdpReceiveResult msg;
                try
                {
                    msg = await udp.ReceiveAsync(wait.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                var cam = ParseProbeMatch(Encoding.UTF8.GetString(msg.Buffer), msg.RemoteEndPoint.Address.ToString());
                if (cam is not null) found.TryAdd(cam.Ip, cam);
            }
        }
        catch (SocketException)
        {
            // multicast yopiq — port skaneri baribir ishlaydi
        }
        return found.Values.ToList();
    }

    internal static string ProbeMessage(Guid id) =>
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" +
        "<e:Envelope xmlns:e=\"http://www.w3.org/2003/05/soap-envelope\" " +
        "xmlns:w=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\" " +
        "xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\" " +
        "xmlns:dn=\"http://www.onvif.org/ver10/network/wsdl\">" +
        "<e:Header><w:MessageID>uuid:" + id + "</w:MessageID>" +
        "<w:To e:mustUnderstand=\"true\">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>" +
        "<w:Action e:mustUnderstand=\"true\">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action>" +
        "</e:Header><e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>";

    /// <summary>ProbeMatch javobidan IP, port, nom va model (Scopes: onvif://www.onvif.org/name/...)</summary>
    internal static DiscoveredCamera? ParseProbeMatch(string xml, string fromIp)
    {
        XDocument doc;
        try
        {
            doc = XDocument.Parse(xml);
        }
        catch (System.Xml.XmlException)
        {
            return null;
        }
        var match = doc.Descendants().FirstOrDefault(e => e.Name.LocalName == "ProbeMatch");
        if (match is null) return null;
        var xaddrs = match.Elements().FirstOrDefault(e => e.Name.LocalName == "XAddrs")?.Value ?? "";
        var scopes = match.Elements().FirstOrDefault(e => e.Name.LocalName == "Scopes")?.Value ?? "";

        string ip = fromIp;
        int? port = null;
        foreach (var x in xaddrs.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            if (!Uri.TryCreate(x, UriKind.Absolute, out var u) || u.HostNameType != UriHostNameType.IPv4) continue;
            ip = u.Host;
            port = u.Port;
            if (u.Host == fromIp) break; // bir nechta manzil bo'lsa — javob kelgani
        }
        string? Scope(string key) => scopes.Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Select(s => ScopeRe().Match(s))
            .Where(m => m.Success && m.Groups["k"].Value.Equals(key, StringComparison.OrdinalIgnoreCase))
            .Select(m => Clip(Uri.UnescapeDataString(m.Groups["v"].Value)))
            .FirstOrDefault();
        return new DiscoveredCamera(ip, port, Scope("name"), Scope("hardware"));
    }

    private static string Clip(string s) => s.Length > 120 ? s[..120] : s;

    [GeneratedRegex(@"^onvif://www\.onvif\.org/(?<k>[a-z]+)/(?<v>.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex ScopeRe();

    // --- SADP (Hikvision/EZVIZ) ---

    /// <summary>
    /// SADP so'rovi: qurilmalar javobni ko'pincha multicast guruhga (37020) yuboradi, shuning uchun
    /// 37020 portda guruhga qo'shilib tinglanadi; port band bo'lsa — vaqtinchalik portda (unicast javoblar).
    /// </summary>
    private static async Task<IReadOnlyList<DiscoveredCamera>> SadpAsync(IPAddress? local, CancellationToken ct)
    {
        var found = new Dictionary<string, DiscoveredCamera>();
        var group = IPAddress.Parse("239.255.255.250");
        UdpClient udp;
        try
        {
            udp = new UdpClient(AddressFamily.InterNetwork);
            udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            try
            {
                udp.Client.Bind(new IPEndPoint(IPAddress.Any, SadpPort));
            }
            catch (SocketException)
            {
                udp.Dispose();
                udp = new UdpClient(new IPEndPoint(IPAddress.Any, 0));
            }
        }
        catch (SocketException)
        {
            return [];
        }
        using (udp)
        {
            try
            {
                udp.Client.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastTimeToLive, 2);
                if (local is not null)
                {
                    udp.Client.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastInterface, local.GetAddressBytes());
                    udp.JoinMulticastGroup(group, local);
                }
                else
                {
                    udp.JoinMulticastGroup(group);
                }
                var probe = Encoding.UTF8.GetBytes(SadpProbeMessage(Guid.NewGuid()));
                var to = new IPEndPoint(group, SadpPort);
                await udp.SendAsync(probe, to, ct).ConfigureAwait(false);
                await Task.Delay(150, ct).ConfigureAwait(false);
                await udp.SendAsync(probe, to, ct).ConfigureAwait(false);

                using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
                wait.CancelAfter(OnvifWait);
                while (!wait.IsCancellationRequested)
                {
                    UdpReceiveResult msg;
                    try
                    {
                        msg = await udp.ReceiveAsync(wait.Token).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        break;
                    }
                    var cam = ParseSadpReply(Encoding.UTF8.GetString(msg.Buffer), msg.RemoteEndPoint.Address.ToString());
                    if (cam is not null) found.TryAdd(cam.Ip, cam);
                }
            }
            catch (SocketException)
            {
                // multicast yopiq — ONVIF va port skaneri baribir ishlaydi
            }
        }
        return found.Values.ToList();
    }

    internal static string SadpProbeMessage(Guid id) =>
        "<?xml version=\"1.0\" encoding=\"utf-8\"?><Probe><Uuid>" + id.ToString().ToUpperInvariant() +
        "</Uuid><Types>inquiry</Types></Probe>";

    /// <summary>SADP `ProbeMatch` javobi: IPv4Address, DeviceSN, MAC, DeviceDescription (o'z so'rovimiz — null)</summary>
    internal static DiscoveredCamera? ParseSadpReply(string xml, string fromIp)
    {
        XDocument doc;
        try
        {
            doc = XDocument.Parse(xml);
        }
        catch (System.Xml.XmlException)
        {
            return null;
        }
        var root = doc.Root;
        if (root is null || root.Name.LocalName != "ProbeMatch") return null;
        string? Get(string name)
        {
            var v = root.Elements().FirstOrDefault(e => e.Name.LocalName.Equals(name, StringComparison.OrdinalIgnoreCase))?.Value.Trim();
            return string.IsNullOrEmpty(v) ? null : v;
        }
        var ip = Get("IPv4Address");
        if (ip is null || !IPAddress.TryParse(ip, out var a) || a.AddressFamily != AddressFamily.InterNetwork || ip == "0.0.0.0")
            ip = fromIp;
        var serial = Get("DeviceSN");
        if (serial is null) return null;
        var desc = Get("DeviceDescription") ?? Get("DeviceType");
        return new DiscoveredCamera(
            ip,
            null,
            desc is null ? null : Clip(desc),
            null,
            serial.Length > 80 ? serial[^80..] : serial,
            Get("MAC") is { Length: <= 32 } mac ? mac : null);
    }

    // --- RTSP port ---

    private static async Task<IReadOnlyList<string>> RtspPortScanAsync(IPAddress self, IPAddress mask, CancellationToken ct)
    {
        var (network, prefix) = LanScanner.ScanRange(self, mask);
        var hosts = LanScanner.Hosts(network, prefix).Where(ip => !ip.Equals(self)).ToList();
        var open = new List<string>();
        using var gate = new SemaphoreSlim(MaxParallel);
        await Task.WhenAll(hosts.Select(async ip =>
        {
            await gate.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                if (await IsOpenAsync(ip, RtspPort, ct).ConfigureAwait(false))
                    lock (open) open.Add(ip.ToString());
            }
            finally
            {
                gate.Release();
            }
        })).ConfigureAwait(false);
        return open;
    }

    private static async Task<bool> IsOpenAsync(IPAddress ip, int port, CancellationToken ct)
    {
        using var tcp = new TcpClient();
        using var t = CancellationTokenSource.CreateLinkedTokenSource(ct);
        t.CancelAfter(PortTimeout);
        try
        {
            await tcp.ConnectAsync(ip, port, t.Token).ConfigureAwait(false);
            return true;
        }
        catch (Exception e) when (e is SocketException or OperationCanceledException)
        {
            return false;
        }
    }
}
