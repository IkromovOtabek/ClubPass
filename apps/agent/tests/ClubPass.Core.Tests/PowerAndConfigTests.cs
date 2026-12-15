using System.Text.Json;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Core.Tests;

public class PowerAndConfigTests
{
    private readonly FakeMonotonic _mono = new();
    private readonly FakeServer _server = new();
    private readonly AgentCore _core;
    private readonly List<AgentEffect> _effects = [];
    private readonly List<string> _wakes = [];

    public PowerAndConfigTests()
    {
        _core = new AgentCore(FakeServer.AgentKey, _mono);
        _core.Effect += _effects.Add;
        _core.WakeRequested += _wakes.Add;
    }

    [Fact]
    public void magic_packet_6_ta_FF_va_16_marta_MAC()
    {
        var mac = WakeOnLan.ParseMac("aa-bb-cc-dd-ee-0f")!;
        Assert.Equal(new byte[] { 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0x0F }, mac);
        var packet = WakeOnLan.BuildPacket(mac);
        Assert.Equal(102, packet.Length);
        Assert.All(packet[..6], b => Assert.Equal(0xFF, b));
        for (var i = 0; i < 16; i++) Assert.Equal(mac, packet[(6 + i * 6)..(12 + i * 6)]);
        Assert.Equal("AA:BB:CC:DD:EE:0F", WakeOnLan.FormatMac(mac));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("AA:BB:CC")]
    [InlineData("GG:BB:CC:DD:EE:FF")]
    [InlineData("AAA:BB:CC:DD:EE:F")]
    public void notogri_MAC_null(string? mac) => Assert.Null(WakeOnLan.ParseMac(mac));

    [Fact]
    public void ochirish_va_uygotish_buyruqlari()
    {
        _core.OnPcShutdown();
        _core.OnPcWake(new PcWakePayload("pc-2", "AA:BB:CC:DD:EE:02"));
        Assert.Equal([AgentEffect.Shutdown], _effects);
        Assert.Equal(["AA:BB:CC:DD:EE:02"], _wakes);
    }

    [Fact]
    public void fon_ready_va_config_bilan_keladi_server_manzili_saqlanadi()
    {
        _core.SetServerUrl("http://192.168.1.10:4000/");
        _core.OnReady(FakeServer.Ready() with { Config = new AgentConfigPayload(null, "aurora") });
        Assert.Equal("aurora", _core.View.Background);
        Assert.Equal("http://192.168.1.10:4000", _core.View.ServerUrl);
        _core.OnConfig(new AgentConfigPayload(null, "asset:0f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b"));
        Assert.StartsWith("asset:", _core.View.Background, StringComparison.Ordinal);
        _core.OnConfig(new AgentConfigPayload(null));
        Assert.Null(_core.View.Background);
    }

    [Fact]
    public void ekran_shabloni_ready_va_config_bilan_keladi()
    {
        _core.OnReady(FakeServer.Ready() with { Config = new AgentConfigPayload(null, Theme: "cinema") });
        Assert.Equal("cinema", _core.View.Theme);
        _core.OnConfig(new AgentConfigPayload(null, "aurora", Theme: "library"));
        Assert.Equal("library", _core.View.Theme);
        Assert.Equal("aurora", _core.View.Background);
        // Eski server (theme yo'q) yoki null — neon
        _core.OnConfig(new AgentConfigPayload(null));
        Assert.Null(_core.View.Theme);
    }

    [Fact]
    public void tema_moslamalari_keladi_notogri_maydon_etiborsiz()
    {
        var raw = System.Text.Json.JsonDocument.Parse(
            "{\"primary\":\"#22d3ee\",\"secondary\":\"qizil\",\"tileSize\":\"L\",\"shape\":\"rounded\",\"glow\":true,\"banner\":\"ha\"}")
            .RootElement;
        _core.OnConfig(new AgentConfigPayload(null, Theme: "arena", ThemeOptions: raw));
        var o = _core.View.ThemeOptions;
        Assert.NotNull(o);
        Assert.Equal("#22D3EE", o.Primary);
        Assert.Null(o.Secondary);
        Assert.Equal(1.25, o.TileScale);
        Assert.Equal("rounded", o.Shape);
        Assert.True(o.Glow);
        Assert.Null(o.Banner);
        // Moslama olib tashlansa — tema o'z holicha
        _core.OnConfig(new AgentConfigPayload(null, Theme: "arena"));
        Assert.Null(_core.View.ThemeOptions);
    }

    [Fact]
    public void tarif_almashsa_qolgan_vaqt_yangi_narxdan()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(1), balance: 2_000, perMinute: 100));
        Assert.Equal(21, _core.View.MinutesLeft); // 2000/100 + 1

        var tick = _server.Tick(_server.Now + TimeSpan.FromMinutes(2), 1_800) with { PricePerMinute = "200" };
        _core.OnSessionTick(tick);
        Assert.Equal(200, _core.View.PricePerMinuteTiyin);
        Assert.Equal(11, _core.View.MinutesLeft); // 1800/200 + 2 daqiqa to'langan
    }

    [Fact]
    public void summa_bilan_ochilgan_naqd_sessiya()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.StartCash(prepaidMinutes: 29) with { PrepaidAmount = "500000" });
        Assert.Equal(500_000, _core.View.PrepaidAmountTiyin);
        Assert.Equal(29, _core.View.MinutesLeft);
        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.PrepaidOver));
        Assert.Null(_core.View.PrepaidAmountTiyin);
    }

    [Fact]
    public void holat_payloadida_null_maydonlar_yuborilmaydi()
    {
        var json = JsonSerializer.Serialize(
            new AgentHealthPayload("AA:BB:CC:DD:EE:01", null, 42.5, null, true, null, 12),
            ProtocolJson.Options);
        Assert.Equal("""{"macAddress":"AA:BB:CC:DD:EE:01","diskFreePct":42.5,"mouse":true,"pingMs":12}""", json);
    }

    [Fact]
    public void yangi_maydonlarsiz_eski_server_xabarlari_oqiladi()
    {
        var game = JsonSerializer.Deserialize<CatalogGame>(
            """{"id":"g","name":"CS2","exePath":"C:\\cs2.exe","args":null,"iconUrl":null}""", ProtocolJson.Options)!;
        Assert.Null(game.Group);
        var withGroup = JsonSerializer.Deserialize<CatalogGame>(
            """{"id":"g","name":"CS2","exePath":"C:\\cs2.exe","args":null,"iconUrl":null,"group":"Shooter"}""",
            ProtocolJson.Options)!;
        Assert.Equal("Shooter", withGroup.Group);
    }
}
