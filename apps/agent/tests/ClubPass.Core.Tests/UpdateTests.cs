using System.Net;
using System.Security.Cryptography;
using ClubPass.Core.Protocol;
using ClubPass.Core.Update;
using Microsoft.Extensions.Logging.Abstractions;

namespace ClubPass.Core.Tests;

public sealed class UpdateTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "cp-upd-" + Guid.NewGuid().ToString("N"));
    private static readonly byte[] Zip = "PK-fake-agent-zip"u8.ToArray();
    private static readonly string Sha = Convert.ToHexString(SHA256.HashData(Zip)).ToLowerInvariant();

    public void Dispose()
    {
        if (Directory.Exists(_dir)) Directory.Delete(_dir, recursive: true);
    }

    private sealed class Handler(byte[] body) : HttpMessageHandler
    {
        public List<Uri> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add(request.RequestUri!);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(body) });
        }
    }

    [Theory]
    [InlineData("0.1.5", "0.1.4", true)]
    [InlineData("0.1.10", "0.1.9", true)]
    [InlineData("0.1.4", "0.1.4", false)]
    [InlineData("0.1.3", "0.1.4", false)]
    [InlineData("abc", "0.1.4", false)]
    [InlineData("0.2.0", "noma'lum", true)]
    public void versiyani_solishtiradi(string target, string current, bool newer) =>
        Assert.Equal(newer, AgentUpdater.IsNewer(target, current));

    private (AgentUpdater updater, List<AgentUpdateStatusPayload> reports, List<string> installs, Handler http) Make(
        byte[] body, Func<bool>? busy = null)
    {
        var reports = new List<AgentUpdateStatusPayload>();
        var installs = new List<string>();
        var http = new Handler(body);
        var updater = new AgentUpdater(
            "https://srv.test/",
            "0.1.4",
            _dir,
            busy ?? (() => false),
            (zip, ver, _) =>
            {
                installs.Add(ver + ":" + File.ReadAllBytes(zip).Length);
                return Task.CompletedTask;
            },
            r =>
            {
                lock (reports) reports.Add(r);
                return Task.CompletedTask;
            },
            NullLogger.Instance,
            http,
            TimeSpan.FromMilliseconds(20));
        return (updater, reports, installs, http);
    }

    [Fact]
    public async Task xesh_mos_bolsa_yuklab_ornatadi()
    {
        var (u, reports, installs, http) = Make(Zip);
        await u.Request(new PcAgentUpdatePayload("0.1.5", Sha), default)!;
        Assert.Equal(new Uri("https://srv.test/app/agent/download"), Assert.Single(http.Requests));
        Assert.Equal(["0.1.5:" + Zip.Length], installs);
        Assert.Equal([AgentUpdateState.Downloading, AgentUpdateState.Installing], reports.Select(r => r.State));
    }

    [Fact]
    public async Task xesh_mos_kelmasa_ornatmaydi_va_faylni_ochiradi()
    {
        var (u, reports, installs, _) = Make("PK-boshqa-fayl"u8.ToArray());
        await u.Request(new PcAgentUpdatePayload("0.1.5", Sha), default)!;
        Assert.Empty(installs);
        Assert.Equal(AgentUpdateState.Failed, reports[^1].State);
        Assert.Contains("xeshi mos emas", reports[^1].Error);
        Assert.Empty(Directory.Exists(_dir) ? Directory.GetFiles(_dir) : []);
    }

    [Fact]
    public void eski_yoki_bir_xil_versiyani_rad_etadi()
    {
        var (u, reports, _, http) = Make(Zip);
        Assert.Null(u.Request(new PcAgentUpdatePayload("0.1.4", Sha), default));
        Assert.Empty(http.Requests);
        Assert.Empty(reports);
    }

    [Fact]
    public async Task band_paytida_kutadi_keyin_ornatadi()
    {
        var busy = true;
        var (u, reports, installs, _) = Make(Zip, () => Volatile.Read(ref busy));
        var task = u.Request(new PcAgentUpdatePayload("0.1.5", Sha), default)!;
        await Task.Delay(100);
        Assert.Empty(installs);
        // Bir vaqtda ikkinchisi boshlanmaydi
        Assert.Null(u.Request(new PcAgentUpdatePayload("0.1.5", Sha), default));
        Volatile.Write(ref busy, false);
        await task;
        Assert.Single(installs);
        Assert.Equal(AgentUpdateState.Waiting, reports[0].State);
    }
}
