using System.Net;
using System.Net.Sockets;
using System.Text;
using ClubPass.Ulash;

namespace ClubPass.Core.Tests;

/// <summary>O'yin kompyuteridagi ulash dasturi glavniyni tarmoqdan topishi</summary>
public class GlavniyFinderTests
{
    private const string Ok = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n";

    [Fact]
    public void Nomi_va_ip_korsatiladi()
    {
        var g = GlavniyFinder.ParseStatus(Ok + """{"offline":true,"clubName":"Arena \u001b[2J","computerName":"ADMIN-PC","license":{"state":"NONE"}}""", "192.168.1.10");
        Assert.Equal("Arena [2J — 192.168.1.10 (ADMIN-PC)", g!.ToString());
        Assert.Equal("http://192.168.1.10:4000", g.Url);
    }

    [Theory]
    [InlineData(Ok + "{\"offline\":false}")]
    [InlineData(Ok + "<html>router</html>")]
    [InlineData("HTTP/1.1 404 Not Found\r\n\r\n{\"offline\":true}")]
    [InlineData("SSH-2.0-OpenSSH")]
    public void Bulut_va_begona_qurilma_glavniy_emas(string response) =>
        Assert.Null(GlavniyFinder.ParseStatus(response, "192.168.1.1"));

    [Theory]
    [InlineData(" 192.168.1.10 ", "192.168.1.10", 4000)]
    [InlineData("http://10.0.0.5:4100/", "10.0.0.5", 4100)]
    public void Qolda_yozilgan_ip(string input, string host, int port) =>
        Assert.Equal(new KeyValuePair<string, int>(host, port), GlavniyFinder.ParseAddress(input));

    [Theory]
    [InlineData("8.8.8.8")]
    [InlineData("192.168.1.300")]
    [InlineData("192.168.1.10:99999")]
    [InlineData("192.168.1.10' ; calc")]
    [InlineData("https://club.example.uz")]
    public void Notogri_yoki_tashqi_manzil_qabul_qilinmaydi(string input) => Assert.Null(GlavniyFinder.ParseAddress(input));

    [Fact]
    public void Ozi_chiqarib_tashlanadi_va_keng_tarmoqda_faqat_oz_bolagi()
    {
        var hosts = GlavniyFinder.Hosts(IPAddress.Parse("10.1.2.3"), IPAddress.Parse("255.255.0.0")).ToList();
        Assert.Equal(253, hosts.Count);
        Assert.Contains("10.1.2.254", hosts);
        Assert.DoesNotContain("10.1.2.3", hosts);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Tarmoq_orqali_soraladi_va_jim_server_kutdirib_qoymaydi(bool answers)
    {
        using var server = new TcpListener(IPAddress.Loopback, 0);
        server.Start();
        var port = ((IPEndPoint)server.LocalEndpoint).Port;
        var probe = GlavniyFinder.ProbeAsync("127.0.0.1", port);
        using var client = await server.AcceptTcpClientAsync();
        if (answers)
        {
            await client.GetStream().WriteAsync(Encoding.UTF8.GetBytes(Ok + "{\"offline\":true,\"clubName\":\"Arena\"}"));
            client.Close();
        }
        var g = await probe.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(answers ? "Arena" : null, g?.Club);
    }
}
