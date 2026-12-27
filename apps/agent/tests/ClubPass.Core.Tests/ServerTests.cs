using ClubPass.Server;
using Xunit;

namespace ClubPass.Core.Tests;

/// <summary>Glavniy kompyuter xizmati (ClubPass.Server)</summary>
public class ServerTests
{
    [Fact]
    public void Lokal_ip_haqiqiy_kartadan_olinadi()
    {
        var ip = LanAddress.Pick(
        [
            new LanCandidate("172.20.0.1", HasGateway: true, Ethernet: true, Virtual: true),
            new LanCandidate("192.168.1.20", HasGateway: true, Ethernet: false, Virtual: false),
            new LanCandidate("192.168.1.10", HasGateway: true, Ethernet: true, Virtual: false),
            new LanCandidate("169.254.3.4", HasGateway: false, Ethernet: true, Virtual: false),
        ]);
        Assert.Equal("192.168.1.10", ip);
    }

    [Fact]
    public void Internetsiz_tarmoqda_shlyuzsiz_ham_topiladi()
    {
        Assert.Equal("10.0.0.5", LanAddress.Pick([new LanCandidate("10.0.0.5", false, true, false)]));
        Assert.Null(LanAddress.Pick([new LanCandidate("169.254.3.4", false, true, false)]));
    }

    [Theory]
    [InlineData("172.16.0.1", true)]
    [InlineData("172.32.0.1", false)]
    [InlineData("8.8.8.8", false)]
    [InlineData("yo'q", false)]
    public void Faqat_lokal_manzillar(string ip, bool expected) => Assert.Equal(expected, LanAddress.IsPrivate(ip));

    [Fact]
    public void Sirlar_bir_marta_yaratiladi()
    {
        var dir = Directory.CreateTempSubdirectory().FullName;
        try
        {
            var file = Path.Combine(dir, "ichki", "server.json");
            var first = ServerSecrets.LoadOrCreate(file);
            Assert.Equal(first, ServerSecrets.LoadOrCreate(file));
            Assert.True(first.JwtSecret.Length >= 32);
            Assert.NotEqual(first.JwtSecret, first.DbPassword);
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    [Fact]
    public void Baza_va_kesh_faqat_shu_kompyuterdan_agent_manzili_esa_lokal_ip()
    {
        var layout = new ServerLayout("/srv", "/data");
        var secrets = new ServerSecrets("db", "jwt", "bot", "media");
        var api = ServerStack.Api(layout, secrets, "192.168.1.10").Env;
        Assert.Equal("http://192.168.1.10:4000", api["LOCAL_SERVER_URL"]);
        Assert.Equal("true", api["OFFLINE_MODE"]);
        Assert.Contains("@127.0.0.1:5441/", api["DATABASE_URL"], StringComparison.Ordinal);
        Assert.Equal("127.0.0.1", ServerStack.Cache(layout).Args[1]);
        Assert.Equal("127.0.0.1", ServerStack.Admin(layout).Env["HOSTNAME"]);
    }

    [Theory]
    [InlineData("2026-12-27T03:00:00", "2026-12-27T05:30:00")]
    [InlineData("2026-12-27T18:00:00", "2026-12-28T05:30:00")]
    public void Zaxira_har_kecha_0530da(string now, string next) =>
        Assert.Equal(DateTime.Parse(next), BackupService.NextRun(DateTime.Parse(now)));
}
