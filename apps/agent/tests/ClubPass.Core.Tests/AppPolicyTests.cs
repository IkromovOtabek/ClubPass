using ClubPass.Core.Processes;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Core.Tests;

public class AppPolicyTests
{
    [Theory]
    [InlineData(@"C:\Games\CS2.EXE", "cs2")]
    [InlineData("steam.exe", "steam")]
    [InlineData("  Dota2 ", "dota2")]
    [InlineData("C:/Tools/cheatengine-x86_64.exe", "cheatengine-x86_64")]
    public void nom_server_bilan_bir_xil_normallashadi(string input, string expected) =>
        Assert.Equal(expected, AppPolicy.Normalize(input));

    [Fact]
    public void taqiqlangan_faqat_foydalanuvchi_sessiyasida()
    {
        var blocked = new HashSet<string> { "cheatengine" };
        Assert.True(AppPolicy.IsBlocked("CheatEngine", 2, 2, blocked));
        Assert.False(AppPolicy.IsBlocked("CheatEngine", 0, 2, blocked)); // xizmat sessiyasi
        Assert.False(AppPolicy.IsBlocked("cs2", 2, 2, blocked));
        Assert.False(AppPolicy.IsBlocked("CheatEngine", 2, 2, new HashSet<string>()));
    }

    [Fact]
    public void statistika_uchun_tizim_jarayonlari_chiqarib_tashlanadi()
    {
        var apps = AppPolicy.UserApps(
            [("explorer", 2), ("cs2", 2), ("CS2", 2), ("steam", 2), ("ClubPass.Shell", 2), ("svchost", 0), ("game", 0)],
            2);
        Assert.Equal(["cs2", "steam"], apps);
        Assert.Empty(AppPolicy.UserApps([("cs2", 2)], 0));
    }

    [Fact]
    public void taqiqlangan_royxat_configdan_olinadi_null_kelsa_saqlanadi()
    {
        var core = new AgentCore(FakeServer.AgentKey, new FakeMonotonic());
        core.OnReady(FakeServer.Ready() with
        {
            Config = new AgentConfigPayload(null, null, ["CheatEngine.exe", "tor"]),
        });
        Assert.Equal(new HashSet<string> { "cheatengine", "tor" }, core.BlockedApps);
        core.OnConfig(new AgentConfigPayload(null, "aurora")); // fon o'zgardi — ro'yxat qoladi
        Assert.Equal(2, core.BlockedApps.Count);
        core.OnConfig(new AgentConfigPayload(null, null, []));
        Assert.Empty(core.BlockedApps);

        string? killed = null;
        core.KillProcessRequested += n => killed = n;
        core.OnPcKillProcess(new PcKillProcessPayload("CS2.EXE"));
        Assert.Equal("cs2", killed);
    }

    [Fact]
    public void ekran_rasmi_sorovi_va_javob_formati()
    {
        var core = new AgentCore(FakeServer.AgentKey, new FakeMonotonic());
        string? requested = null;
        core.ScreenshotRequested += id => requested = id;
        core.OnPcScreenshot(new PcScreenshotPayload("8b2f1c1e-1111-4222-8333-444455556666"));
        Assert.Equal("8b2f1c1e-1111-4222-8333-444455556666", requested);

        // Server sxemasi (agentScreenshotSchema) camelCase kutadi; null maydonlar nullish
        var json = System.Text.Json.JsonSerializer.Serialize(
            new AgentScreenshotPayload("r1", Error: "Shell ulanmagan"), ProtocolJson.Options);
        Assert.Contains("\"requestId\":\"r1\"", json, StringComparison.Ordinal);
        Assert.Contains("\"error\":\"Shell ulanmagan\"", json, StringComparison.Ordinal);

        // Rasm IPC qatoriga (JSON o'rami bilan) sig'adi
        Assert.True(ClubPass.Core.Ipc.ShellIpc.MaxScreenshotBase64 + 1024 < ClubPass.Core.Ipc.ShellIpc.MaxLineLength);
    }
}
