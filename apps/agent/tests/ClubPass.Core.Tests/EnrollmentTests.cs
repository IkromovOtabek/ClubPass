using System.Net;
using System.Text;
using System.Text.Json;
using ClubPass.Core.Config;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;
using Microsoft.Extensions.Logging.Abstractions;

namespace ClubPass.Core.Tests;

public class LanScannerTests
{
    [Fact]
    public void windows_arp_jadvali_oqiladi_broadcast_va_multicast_tashlanadi()
    {
        const string output = """

            Interface: 192.168.1.20 --- 0xb
              Internet Address      Physical Address      Type
              192.168.1.1           aa-bb-cc-dd-ee-ff     dynamic
              192.168.1.35          0c-ef-15-83-8e-10     dynamic
              192.168.1.255         ff-ff-ff-ff-ff-ff     static
              224.0.0.22            01-00-5e-00-00-16     static
              239.255.255.250       01-00-5e-7f-ff-fa     static

            """;
        var entries = LanScanner.ParseArpTable(output.Replace("\n", "\r\n", StringComparison.Ordinal));
        Assert.Equal(
            [("192.168.1.1", "AA:BB:CC:DD:EE:FF"), ("192.168.1.35", "0C:EF:15:83:8E:10")],
            entries.Select(e => (e.Ip.ToString(), e.Mac)));
    }

    [Fact]
    public void rus_windows_arp_jadvali_kodirovkasi_buzilgan_turi_bilan_ham_oqiladi()
    {
        // Rus Windows: "динамический" OEM (cp866) kodirovkada keladi va UTF-8 sifatida "�" bo'lib o'qiladi
        const string output = """

            Интерфейс: 192.168.0.4 --- 0xe
              192.168.0.1           38-91-48-d1-22-d4     \uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD
              192.168.0.3           fc-aa-14-76-a0-34     динамический
              192.168.0.255         ff-ff-ff-ff-ff-ff     статический
              224.0.0.22            01-00-5e-00-00-16     статический
            """;
        var entries = LanScanner.ParseArpTable(output.Replace("\\uFFFD", "\uFFFD", StringComparison.Ordinal));
        Assert.Equal(
            [("192.168.0.1", "38:91:48:D1:22:D4"), ("192.168.0.3", "FC:AA:14:76:A0:34")],
            entries.Select(e => (e.Ip.ToString(), e.Mac)));
    }

    [Fact]
    public void macos_arp_jadvali_bosh_nollar_tiklanadi_toliqsiz_tashlanadi()
    {
        const string output = """
            ? (192.168.1.1) at c:ef:15:83:8e:10 on en0 ifscope [ethernet]
            ? (192.168.1.11) at 92:bb:ae:d3:61:e5 on en0 ifscope permanent [ethernet]
            ? (192.168.1.40) at (incomplete) on en0 ifscope [ethernet]
            router.lan (192.168.1.50) at 0:1a:2b:3:4:5 on en0 ifscope [ethernet]
            ? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]
            ? (224.0.0.251) at 1:0:5e:0:0:fb on en0 ifscope permanent [ethernet]
            ? (192.168.1.77) at 3:0:0:0:0:1 on en0 ifscope [ethernet]
            """;
        var entries = LanScanner.ParseArpTable(output);
        Assert.Equal(
            [
                ("192.168.1.1", "0C:EF:15:83:8E:10"),
                ("192.168.1.11", "92:BB:AE:D3:61:E5"),
                ("192.168.1.50", "00:1A:2B:03:04:05"),
            ],
            entries.Select(e => (e.Ip.ToString(), e.Mac)));
    }

    [Theory]
    [InlineData("a:b:c:d:e:f", "0A:0B:0C:0D:0E:0F")]
    [InlineData("AA-bb-CC-dd-EE-ff", "AA:BB:CC:DD:EE:FF")]
    [InlineData("aa:bb:cc", null)]
    [InlineData("aaa:bb:cc:dd:ee:ff", null)]
    [InlineData("zz:bb:cc:dd:ee:ff", null)]
    public void mac_normallashtiriladi(string input, string? expected) =>
        Assert.Equal(expected, LanScanner.NormalizeMac(input));

    [Theory]
    [InlineData("192.168.1.37", "255.255.255.0", "192.168.1.0", 24)]
    [InlineData("10.0.5.9", "255.255.0.0", "10.0.5.0", 24)] // keng tarmoq — faqat o'zimizning /24
    [InlineData("10.0.5.130", "255.255.255.128", "10.0.5.128", 25)]
    public void skanerlanadigan_tarmoq(string ip, string mask, string network, int prefix)
    {
        var (net, p) = LanScanner.ScanRange(IPAddress.Parse(ip), IPAddress.Parse(mask));
        Assert.Equal(network, net.ToString());
        Assert.Equal(prefix, p);
    }

    [Theory]
    [InlineData("192.168.1.5", true)]
    [InlineData("192.168.1.254", true)]
    [InlineData("192.168.1.0", false)]
    [InlineData("192.168.1.255", false)]
    [InlineData("192.168.2.5", false)]
    public void tarmoqqa_tegishlilik(string ip, bool expected) =>
        Assert.Equal(expected, LanScanner.InSubnet(IPAddress.Parse(ip), IPAddress.Parse("192.168.1.0"), 24));
}

public class EnrollmentProtocolTests
{
    [Fact]
    public void device_info_camelCase_va_null_maydonlar_yuborilmaydi()
    {
        var json = JsonSerializer.Serialize(
            new DeviceInfo { Hostname = "PC-07", ConnectionType = NetConnectionType.Ethernet, LinkSpeedMbps = 1000, RamGb = 15.9 },
            ProtocolJson.Options);
        using var doc = JsonDocument.Parse(json);
        var names = doc.RootElement.EnumerateObject().Select(p => p.Name).ToList();
        Assert.Equal(["hostname", "connectionType", "linkSpeedMbps", "ramGb"], names);
        Assert.Equal("ETHERNET", doc.RootElement.GetProperty("connectionType").GetString());
        Assert.Equal(15.9, doc.RootElement.GetProperty("ramGb").GetDouble());
    }

    [Fact]
    public void enroll_sorovi_tokensiz_enrollToken_maydonisiz()
    {
        var json = JsonSerializer.Serialize(
            new AgentEnrollRequest("0f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b", new string('s', 64), null, new DeviceInfo { Hostname = "PC" }),
            ProtocolJson.Options);
        Assert.DoesNotContain("enrollToken", json, StringComparison.Ordinal);
        Assert.Contains("\"deviceId\":\"0f1e2d3c", json, StringComparison.Ordinal);
        Assert.Contains("\"info\":{\"hostname\":\"PC\",\"connectionType\":\"UNKNOWN\"}", json, StringComparison.Ordinal);
    }

    [Fact]
    public void enroll_holati_oqiladi()
    {
        const string json = """
            {"enrollmentId":"e1","status":"UNCLAIMED","claimCode":"ABCD2345","claimExpiresAt":"2026-12-02T10:15:00.000Z",
             "clubName":null,"agentKey":null,"pcId":null,"pcNumber":null}
            """;
        var s = JsonSerializer.Deserialize<AgentEnrollState>(json, ProtocolJson.Options)!;
        Assert.Equal(EnrollmentStatus.Unclaimed, s.Status);
        Assert.Equal("ABCD2345", s.ClaimCode);
        Assert.Equal(new DateTimeOffset(2026, 12, 2, 10, 15, 0, TimeSpan.Zero), s.ClaimExpiresAt);
        Assert.Null(s.AgentKey);

        var approved = JsonSerializer.Deserialize<AgentEnrollState>(
            """{"enrollmentId":"e1","status":"APPROVED","claimCode":null,"claimExpiresAt":null,"clubName":"Arena","agentKey":"cpa_x","pcId":"p1","pcNumber":7}""",
            ProtocolJson.Options)!;
        Assert.Equal(("cpa_x", 7, "Arena"), (approved.AgentKey, approved.PcNumber, approved.ClubName));
    }

    [Fact]
    public void lan_natijasi_hostname_siz_qurilma()
    {
        var json = JsonSerializer.Serialize(
            new LanScanResultPayload("s1", "192.168.1.0/24", [new LanDevice("192.168.1.2", "AA:BB:CC:DD:EE:FF", null)]),
            ProtocolJson.Options);
        Assert.Equal("""{"scanId":"s1","subnet":"192.168.1.0/24","devices":[{"ip":"192.168.1.2","mac":"AA:BB:CC:DD:EE:FF"}]}""", json);
    }

    [Fact]
    public void ulanish_kodi_ekrani_faqat_UNCLAIMED_da_kod_korsatadi()
    {
        var info = new DeviceInfo { Hostname = "PC-07", MacAddress = "AA:BB:CC:DD:EE:FF", LocalIp = "192.168.1.7" };
        var unclaimed = new AgentEnrollState("e1", EnrollmentStatus.Unclaimed, "ABCD2345", DateTimeOffset.UnixEpoch, null, null, null, null);
        var view = ShellView.ForEnrollment(new EnrollProgress(unclaimed, true, null), info, "http://srv:4000/");
        Assert.Equal(ShellMode.Enrolling, view.Mode);
        Assert.True(view.IsLocked);
        Assert.Equal("ABCD2345", view.Enrollment!.ClaimCode);
        Assert.Equal("PC-07", view.Enrollment.Hostname);
        Assert.Equal("http://srv:4000", view.ServerUrl);

        var pending = unclaimed with { Status = EnrollmentStatus.Pending, ClubName = "Arena" };
        var v2 = ShellView.ForEnrollment(new EnrollProgress(pending, true, null), info, "http://srv:4000");
        Assert.Null(v2.Enrollment!.ClaimCode);
        Assert.Equal("Arena", v2.Enrollment.ClubName);
    }
}

public class EnrollmentSettingsTests
{
    [Fact]
    public void kalitsiz_identifikator_saqlanadi_sir_va_token_shifrlanadi()
    {
        var dir = Directory.CreateTempSubdirectory("clubpass-test");
        try
        {
            var store = new SettingsStore(Path.Combine(dir.FullName, "agent.json"), new PlainProtectorX());
            var s = new AgentSettings { ServerUrl = "https://api.example.uz", EnrollToken = "cpe_tok" }.WithNewDeviceIdentity();
            Assert.True(Guid.TryParse(s.DeviceId, out _));
            Assert.InRange(s.DeviceSecret.Length, 32, 128);
            Assert.DoesNotContain('+', s.DeviceSecret);
            store.Save(s);
            var raw = File.ReadAllText(store.Path);
            Assert.DoesNotContain(s.DeviceSecret, raw, StringComparison.Ordinal);
            Assert.DoesNotContain("cpe_tok", raw, StringComparison.Ordinal);

            var loaded = store.Load()!;
            Assert.False(loaded.HasAgentKey);
            Assert.True(loaded.HasDeviceIdentity);
            Assert.Equal(s.DeviceSecret, loaded.DeviceSecret);
            Assert.Equal("cpe_tok", loaded.EnrollToken);

            store.Save(loaded with { AgentKey = "cpa_k", EnrollToken = null });
            var approved = store.Load()!;
            Assert.Equal("cpa_k", approved.AgentKey);
            Assert.Null(approved.EnrollToken);
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    private sealed class PlainProtectorX : ISecretProtector
    {
        public string Protect(string plain) => Convert.ToBase64String(Encoding.UTF8.GetBytes(plain));

        public string Unprotect(string protectedValue) => Encoding.UTF8.GetString(Convert.FromBase64String(protectedValue));
    }
}

public class EnrollmentRunnerTests
{
    [Fact]
    public async Task kod_kutiladi_404_da_qayta_yuboriladi_tasdiqda_kalit_qaytadi()
    {
        var handler = new ScriptedHandler(
            ("agent/enroll", HttpStatusCode.OK, State("UNCLAIMED", code: "ABCD2345")),
            ("agent/enroll/status", HttpStatusCode.NotFound, "{}"),
            ("agent/enroll", HttpStatusCode.OK, State("PENDING", club: "Arena")),
            ("agent/enroll/status", HttpStatusCode.ServiceUnavailable, "{}"),
            ("agent/enroll/status", HttpStatusCode.OK, State("APPROVED", club: "Arena", key: "cpa_new")));
        using var http = new HttpClient(handler);
        using var client = new EnrollmentClient("http://srv", http);
        var runner = new EnrollmentRunner(
            client,
            new EnrollIdentity("0f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b", new string('s', 64), null),
            () => new DeviceInfo { Hostname = "PC" },
            () => throw new InvalidOperationException("kerak emas"),
            NullLogger.Instance)
        {
            PollInterval = TimeSpan.FromMilliseconds(1),
            MaxBackoff = TimeSpan.FromMilliseconds(2),
        };
        var progress = new List<EnrollProgress>();
        runner.Progress += progress.Add;

        var result = await runner.RunAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(10));

        Assert.Equal("cpa_new", result.AgentKey);
        Assert.Equal(["UNCLAIMED", "PENDING", "PENDING", "APPROVED"], progress.Select(p => p.State?.Status));
        Assert.False(progress[2].Online);
        Assert.Empty(handler.Remaining);
    }

    [Fact]
    public async Task conflict_da_yangi_identifikator_token_rad_etilsa_tokensiz()
    {
        var handler = new ScriptedHandler(
            ("agent/enroll", HttpStatusCode.Conflict, "{}"),
            ("agent/enroll", HttpStatusCode.Gone, "{}"),
            ("agent/enroll", HttpStatusCode.OK, State("APPROVED", key: "cpa_k")));
        using var http = new HttpClient(handler);
        using var client = new EnrollmentClient("http://srv/", http);
        var regenerated = 0;
        var runner = new EnrollmentRunner(
            client,
            new EnrollIdentity("0f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b", new string('s', 64), "cpe_old"),
            () => new DeviceInfo { Hostname = "PC" },
            () =>
            {
                regenerated++;
                return new EnrollIdentity("1f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b", new string('t', 64), "cpe_old");
            },
            NullLogger.Instance)
        {
            PollInterval = TimeSpan.FromMilliseconds(1),
        };

        var result = await runner.RunAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(10));

        Assert.Equal("cpa_k", result.AgentKey);
        Assert.Equal(1, regenerated);
        Assert.Contains("1f1e2d3c", handler.Bodies[1], StringComparison.Ordinal);
        Assert.Contains("cpe_old", handler.Bodies[1], StringComparison.Ordinal);
        Assert.DoesNotContain("enrollToken", handler.Bodies[2], StringComparison.Ordinal);
    }

    private static string State(string status, string? code = null, string? club = null, string? key = null) =>
        JsonSerializer.Serialize(
            new AgentEnrollState("e1", status, code, null, club, key, key is null ? null : "p1", key is null ? null : 3),
            ProtocolJson.Options);

    private sealed class ScriptedHandler(params (string Path, HttpStatusCode Code, string Body)[] script) : HttpMessageHandler
    {
        private readonly Queue<(string Path, HttpStatusCode Code, string Body)> _script = new(script);

        public IReadOnlyCollection<(string, HttpStatusCode, string)> Remaining => _script;

        public List<string> Bodies { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var (path, code, body) = _script.Dequeue();
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("/" + path, request.RequestUri!.AbsolutePath);
            Bodies.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            return new HttpResponseMessage(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }
}
