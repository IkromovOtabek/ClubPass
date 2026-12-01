using ClubPass.Core.Protocol;
using ClubPass.Core.Security;

namespace ClubPass.Core.Tests;

public class SecurityTests
{
    // Vektorlar Node'dagi server kodidan olingan (apps/api/src/realtime/agent-key.ts, crypto.pbkdf2Sync)
    private const string NodeSignature = "fb28849f5964f1317013723c5ce5c847bd5dcb5a4b6e8054d7e784562612d848";
    private static readonly DateTimeOffset PaidUntil = DateTimeOffset.Parse("2026-12-01T10:15:30.123Z", System.Globalization.CultureInfo.InvariantCulture);

    private static readonly AgentPin Pin = new(
        "00112233445566778899aabbccddeeff",
        1000,
        "5619120ab4097633a12f0cebc2817c743ed11fc69594f073b2ad47239f59c827");

    [Fact]
    public void paidUntil_imzosi_server_bilan_bir_xil()
    {
        var sig = new PaidUntilSignature(FakeServer.AgentKey);
        Assert.Equal(NodeSignature, sig.Sign(FakeServer.PcId, FakeServer.SessionId, PaidUntil));
        Assert.True(sig.Verify(FakeServer.PcId, FakeServer.SessionId, PaidUntil, NodeSignature));
    }

    [Fact]
    public void soxta_yoki_ozgartirilgan_imzo_rad_etiladi()
    {
        var sig = new PaidUntilSignature(FakeServer.AgentKey);
        Assert.False(sig.Verify(FakeServer.PcId, FakeServer.SessionId, PaidUntil.AddMinutes(30), NodeSignature));
        Assert.False(sig.Verify(FakeServer.PcId, FakeServer.SessionId, PaidUntil, "zz" + NodeSignature[2..]));
        Assert.False(sig.Verify(FakeServer.PcId, FakeServer.SessionId, PaidUntil, "abc"));
        Assert.False(new PaidUntilSignature("boshqa-kalit").Verify(FakeServer.PcId, FakeServer.SessionId, PaidUntil, NodeSignature));
    }

    [Fact]
    public void PIN_server_hashi_bilan_tekshiriladi()
    {
        Assert.True(AdminPinVerifier.Matches(Pin, "4821"));
        Assert.False(AdminPinVerifier.Matches(Pin, "4822"));
        Assert.False(AdminPinVerifier.Matches(Pin, "48a1"));
        Assert.False(AdminPinVerifier.Matches(Pin with { Salt = "xyz" }, "4821"));
    }

    [Fact]
    public void PIN_5_xato_urinishdan_keyin_5_daqiqa_bloklanadi()
    {
        var clock = new FakeMonotonic();
        var v = new AdminPinVerifier(clock);
        Assert.Equal(PinCheckResult.NotConfigured, v.Check(null, "4821"));
        for (var i = 0; i < AdminPinVerifier.MaxAttempts; i++) Assert.Equal(PinCheckResult.Wrong, v.Check(Pin, "0000"));

        // To'g'ri PIN ham bloklangan vaqtda qabul qilinmaydi
        Assert.Equal(PinCheckResult.TooManyAttempts, v.Check(Pin, "4821"));
        clock.Advance(AdminPinVerifier.Lockout);
        Assert.Equal(PinCheckResult.Ok, v.Check(Pin, "4821"));
    }
}
