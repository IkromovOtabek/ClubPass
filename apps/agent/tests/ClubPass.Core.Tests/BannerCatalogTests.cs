using System.Text.Json;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Tests;

public class BannerCatalogTests
{
    [Fact]
    public void Eski_server_bannersiz_katalog_yuboradi()
    {
        var ack = JsonSerializer.Deserialize<CatalogAck>("""{"ok":true,"catalog":{"games":[],"menu":[]}}""", ProtocolJson.Options)!;
        Assert.Null(ack.Catalog!.Banners);
        Assert.Empty(ack.Catalog.LauncherBanners);
        Assert.Empty(ack.Catalog.LockBanners);
        Assert.Equal(TimeSpan.FromSeconds(8), ack.Catalog.BannerInterval);
    }

    [Fact]
    public void Bannerlar_joyi_va_oyin_borligi_boyicha_saralanadi()
    {
        const string json = """
            {"ok":true,"catalog":{
              "games":[{"id":"g1","name":"CS2","exePath":"C:\\cs2.exe","args":null,"iconUrl":null,"group":null}],
              "menu":[],
              "bannerIntervalSec":120,
              "banners":[
                {"id":"b1","kind":"GAME","gameId":"g1","title":"CS2","body":null,"buttonText":null,"imageUrl":"asset:x","onLauncher":true,"onLock":false},
                {"id":"b2","kind":"PROMO","gameId":null,"title":"Turnir","body":"Shanba","buttonText":"Batafsil","imageUrl":null,"onLauncher":false,"onLock":true},
                {"id":"b3","kind":"GAME","gameId":"yoq","title":"Dota","body":null,"buttonText":null,"imageUrl":null,"onLauncher":true,"onLock":true}
              ]}}
            """;
        var catalog = JsonSerializer.Deserialize<CatalogAck>(json, ProtocolJson.Options)!.Catalog!;
        Assert.Equal(["b1"], catalog.LauncherBanners.Select(b => b.Id));
        Assert.Equal(["b2", "b3"], catalog.LockBanners.Select(b => b.Id));
        Assert.True(catalog.Banners![0].IsGame);
        Assert.Equal("Batafsil", catalog.Banners[1].ButtonText);
        Assert.Equal(TimeSpan.FromSeconds(60), catalog.BannerInterval);
    }
}
