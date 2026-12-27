using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace ClubPass.Ulash;

/// <summary>Klub tarmog'ida topilgan glavniy (lokal server) kompyuter.</summary>
internal sealed class Glavniy
{
    public Glavniy(string address, string? club, string? computer)
    {
        Address = address;
        Club = club;
        Computer = computer;
    }

    /// <summary>"192.168.1.10" yoki port boshqacha bo'lsa "192.168.1.10:4100"</summary>
    public string Address { get; }
    public string? Club { get; }
    public string? Computer { get; }
    public string Url => "http://" + (Address.IndexOf(':') < 0 ? Address + ":" + GlavniyFinder.Port : Address);
    public override string ToString() =>
        (Club ?? "Klub hali ochilmagan") + " — " + Address + (Computer == null ? "" : " (" + Computer + ")");
}

/// <summary>
/// Glavniyni topish: shu kompyuter ulangan lokal tarmoqlarning har bir manzilidan (`/24` gacha)
/// `GET :4000/local/status` so'raladi. Multicast/broadcast emas — routerlar uni ko'p to'sadi, alohida port ham kerak emas.
/// </summary>
internal static class GlavniyFinder
{
    public const int Port = 4000;
    private const int MaxParallel = 128;
    private const int MaxResponse = 64 * 1024;
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromMilliseconds(1000);
    private static readonly TimeSpan ReplyTimeout = TimeSpan.FromSeconds(4);

    public static async Task<List<Glavniy>> FindAsync()
    {
        var hosts = LocalNetworks().SelectMany(n => Hosts(n.Key, n.Value)).Distinct().ToList();
        using var gate = new SemaphoreSlim(MaxParallel);
        var found = await Task.WhenAll(hosts.Select(async h =>
        {
            await gate.WaitAsync().ConfigureAwait(false);
            try { return await ProbeAsync(h, Port).ConfigureAwait(false); }
            finally { gate.Release(); }
        })).ConfigureAwait(false);
        return found.Where(g => g != null).Select(g => g!).ToList();
    }

    /// <summary>Shu manzilda glavniy bormi. Bulut serveri yoki boshqa dastur bo'lsa — null.</summary>
    public static async Task<Glavniy?> ProbeAsync(string host, int port)
    {
        using var tcp = new TcpClient();
        try
        {
            if (!await Within(tcp.ConnectAsync(host, port), ConnectTimeout).ConfigureAwait(false)) return null;
            var read = ReadStatusAsync(tcp.GetStream(), host);
            if (!await Within(read, ReplyTimeout).ConfigureAwait(false)) return null;
            return ParseStatus(await read.ConfigureAwait(false), port == Port ? host : host + ":" + port);
        }
        catch (Exception e) when (e is SocketException || e is IOException || e is ObjectDisposedException || e is InvalidOperationException)
        {
            return null;
        }
    }

    /// <summary>HTTP javobi → glavniy. Nomlar boshqa kompyuterdan keladi: boshqaruv belgilari tashlanadi.</summary>
    public static Glavniy? ParseStatus(string response, string address)
    {
        var body = response.IndexOf("\r\n\r\n", StringComparison.Ordinal);
        if (body < 0 || !Regex.IsMatch(response, @"^HTTP/1\.[01] 200 ")) return null;
        try
        {
            using var json = new MemoryStream(Encoding.UTF8.GetBytes(response.Substring(body + 4)));
            var s = new DataContractJsonSerializer(typeof(Status)).ReadObject(json) as Status;
            return s == null || !s.Offline ? null : new Glavniy(address, Clean(s.ClubName), Clean(s.ComputerName));
        }
        catch (SerializationException)
        {
            return null;
        }
    }

    /// <summary>Qo'lda yozilgan manzil: faqat lokal IPv4, ixtiyoriy http:// va port. Noto'g'ri bo'lsa — null.</summary>
    public static KeyValuePair<string, int>? ParseAddress(string input)
    {
        var m = Regex.Match(input.Trim(), @"^(?:http://)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?/?$", RegexOptions.IgnoreCase);
        if (!m.Success || !IPAddress.TryParse(m.Groups[1].Value, out var ip) || !IsPrivate(ip)) return null;
        var port = m.Groups[2].Success ? int.Parse(m.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture) : Port;
        return port < 1 || port > 65535 ? null : new KeyValuePair<string, int>(ip.ToString(), port);
    }

    public static bool IsPrivate(IPAddress ip)
    {
        var b = ip.GetAddressBytes();
        return b.Length == 4 &&
            (b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168));
    }

    /// <summary>Tarmoqdagi manzillar, o'zidan tashqari. /24 dan keng tarmoqda faqat o'z /24 bo'lagi.</summary>
    public static IEnumerable<string> Hosts(IPAddress self, IPAddress mask)
    {
        var me = ToUInt(self);
        var m = ToUInt(mask) | 0xFFFFFF00u;
        for (var a = (me & m) + 1; a < (me | ~m); a++)
            if (a != me) yield return new IPAddress(new[] { (byte)(a >> 24), (byte)(a >> 16), (byte)(a >> 8), (byte)a }).ToString();
    }

    private static IEnumerable<KeyValuePair<IPAddress, IPAddress>> LocalNetworks() =>
        NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Where(u => u.Address.AddressFamily == AddressFamily.InterNetwork && IsPrivate(u.Address))
            .Select(u => new KeyValuePair<IPAddress, IPAddress>(u.Address, u.IPv4Mask));

    private static async Task<string> ReadStatusAsync(NetworkStream stream, string host)
    {
        var req = Encoding.ASCII.GetBytes("GET /local/status HTTP/1.0\r\nHost: " + host + "\r\nConnection: close\r\n\r\n");
        await stream.WriteAsync(req, 0, req.Length).ConfigureAwait(false);
        using var all = new MemoryStream();
        var buf = new byte[4096];
        int n;
        while (all.Length < MaxResponse && (n = await stream.ReadAsync(buf, 0, buf.Length).ConfigureAwait(false)) > 0)
            all.Write(buf, 0, n);
        return Encoding.UTF8.GetString(all.ToArray());
    }

    private static async Task<bool> Within(Task task, TimeSpan limit)
    {
        if (await Task.WhenAny(task, Task.Delay(limit)).ConfigureAwait(false) != task)
        {
            // Ulanish yopilganda chiqadigan xato kuzatilmay qolmasin
            _ = task.ContinueWith(t => _ = t.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
            return false;
        }
        await task.ConfigureAwait(false);
        return true;
    }

    private static string? Clean(string? s)
    {
        var t = new string((s ?? "").Where(c => !char.IsControl(c)).Take(60).ToArray()).Trim();
        return t.Length == 0 ? null : t;
    }

    private static uint ToUInt(IPAddress ip)
    {
        var b = ip.GetAddressBytes();
        return ((uint)b[0] << 24) | ((uint)b[1] << 16) | ((uint)b[2] << 8) | b[3];
    }

    [DataContract]
    internal sealed class Status
    {
        [DataMember(Name = "offline")] public bool Offline { get; set; }
        [DataMember(Name = "clubName")] public string? ClubName { get; set; }
        [DataMember(Name = "computerName")] public string? ComputerName { get; set; }
    }
}
