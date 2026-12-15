using System.Text.Json;
using ClubPass.Core.Protocol;
using Xunit;

namespace ClubPass.Core.Tests;

public class OrderViewTests
{
    private const string Base = """
        "id":"o1","pcId":"p1","pcNumber":3,"sessionId":"s1","status":"NEW","payMethod":"CASH",
        "total":"1200000","paid":false,"note":null,"cancelReason":null,
        "items":[{"name":"Cola","price":"1200000","qty":1}],"createdAt":"2026-12-15T18:30:00.000Z"
        """;

    [Fact]
    public void Admin_yozgan_buyurtma_belgisi_va_vaqti_o_qiladi()
    {
        var o = JsonSerializer.Deserialize<OrderView>("{" + Base + ",\"byStaff\":true}", ProtocolJson.Options)!;
        Assert.True(o.ByStaff);
        Assert.Equal(new DateTimeOffset(2026, 12, 15, 18, 30, 0, TimeSpan.Zero), o.CreatedAt);
    }

    [Fact]
    public void Eski_server_byStaff_yubormasa_false()
    {
        var o = JsonSerializer.Deserialize<OrderView>("{" + Base + "}", ProtocolJson.Options)!;
        Assert.False(o.ByStaff);
    }
}
