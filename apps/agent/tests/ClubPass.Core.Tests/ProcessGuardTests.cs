using System.Text.Json;
using ClubPass.Core.Processes;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Core.Tests;

public class ProcessGuardTests
{
    private const int User = 2;

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private static readonly PcSecurityPolicy Strict = new(
        BlockSystemTools: true,
        RestrictShell: true,
        HideDrives: true,
        BlockUsbStorage: true,
        AppAllowlist: true,
        LockAdminAccounts: true,
        AllowedApps: ["discord"]);

    private static GuardContext Ctx(PcSecurityPolicy policy, IReadOnlySet<string>? blocked = null) => new()
    {
        UserSessionId = User,
        Policy = policy,
        Blocked = blocked ?? new HashSet<string>(),
        InstallDir = @"C:\Program Files\ClubPass",
        WindowsDir = @"C:\Windows",
        UserProfileDir = @"C:\Users\mijoz",
        GameDirs = [@"D:\Games\CS2", @"C:\Program Files (x86)\Steam"],
        UntrustedDirs = [@"C:\Users\mijoz\Downloads", @"C:\Users\mijoz\Desktop", @"C:\Users\mijoz\AppData\Local\Temp", @"C:\Windows\Temp", "E:"],
    };

    private static ProcessFacts P(string name, string? path, int pid = 100, int parent = 1, int session = User) =>
        new(pid, parent, name, path, session);

    [Fact]
    public void explorer_kirish_qobigi_bolsa_yopilmaydi_boshqa_qochish_yopiladi()
    {
        var ctx = Ctx(Strict) with { ExplorerIsLogonShell = true };
        Assert.Equal(GuardVerdict.Allow, ProcessGuard.Decide(P("explorer", @"C:\Windows\explorer.exe"), ctx));
        Assert.Equal(GuardVerdict.KillShellEscape, ProcessGuard.Decide(P("SystemSettings", @"C:\Windows\ImmersiveControlPanel\SystemSettings.exe"), ctx));
        Assert.Equal(GuardVerdict.KillSystemTool, ProcessGuard.Decide(P("cmd", @"C:\Windows\System32\cmd.exe"), ctx));
        Assert.Equal(GuardVerdict.KillShellEscape, ProcessGuard.Decide(P("explorer", @"C:\Windows\explorer.exe"), Ctx(Strict)));
    }

    [Fact]
    public void explorer_kirish_qobigi_vaqt_boyicha_aniqlanadi()
    {
        var start = new DateTime(2026, 12, 15, 16, 0, 0, DateTimeKind.Utc);
        // Siyosat sessiya o'rtasida yoqildi — explorer hali qobiq
        Assert.True(ProcessGuard.IsExplorerLogonShell(true, start.AddMinutes(30), start));
        // Qobiq oldingi kirishda o'rnatilgan — explorer qochish yo'li
        Assert.False(ProcessGuard.IsExplorerLogonShell(true, start.AddDays(-1), start));
        // ClubPass qobig'i o'rnatilmagan
        Assert.True(ProcessGuard.IsExplorerLogonShell(false, null, null));
        // Vaqt noma'lum — ehtiyot: yopiladi
        Assert.False(ProcessGuard.IsExplorerLogonShell(true, null, start));
        Assert.False(ProcessGuard.IsExplorerLogonShell(true, start, null));
    }

    [Theory]
    [InlineData("cmd", @"C:\Windows\System32\cmd.exe", GuardVerdict.KillSystemTool)]
    [InlineData("powershell", @"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe", GuardVerdict.KillSystemTool)]
    [InlineData("Taskmgr", @"C:\Windows\System32\Taskmgr.exe", GuardVerdict.KillSystemTool)]
    [InlineData("regedit", @"C:\Windows\regedit.exe", GuardVerdict.KillSystemTool)]
    [InlineData("explorer", @"C:\Windows\explorer.exe", GuardVerdict.KillShellEscape)]
    [InlineData("SystemSettings", @"C:\Windows\ImmersiveControlPanel\SystemSettings.exe", GuardVerdict.KillShellEscape)]
    [InlineData("notepad", @"C:\Windows\System32\notepad.exe", GuardVerdict.Allow)]
    [InlineData("cs2", @"D:\Games\CS2\game\bin\win64\cs2.exe", GuardVerdict.Allow)]
    [InlineData("steamwebhelper", @"C:\Program Files (x86)\Steam\bin\cef\steamwebhelper.exe", GuardVerdict.Allow)]
    [InlineData("Discord", @"C:\Users\mijoz\AppData\Local\Discord\app-1.0\Discord.exe", GuardVerdict.Allow)]
    [InlineData("chrome", @"C:\Program Files\Google\Chrome\Application\chrome.exe", GuardVerdict.KillNotAllowed)]
    [InlineData("discord", @"C:\Users\mijoz\Downloads\discord.exe", GuardVerdict.KillUntrustedLocation)]
    [InlineData("cs2", @"E:\cs2.exe", GuardVerdict.KillUntrustedLocation)]
    [InlineData("svchost", @"C:\Users\mijoz\AppData\Roaming\svchost.exe", GuardVerdict.KillNotAllowed)]
    [InlineData("nvcontainer", @"C:\Program Files\NVIDIA Corporation\NvContainer\nvcontainer.exe", GuardVerdict.Allow)]
    [InlineData("nvcplui", @"C:\Program Files\WindowsApps\NVIDIACorp.NVIDIAControlPanel_8.1.967.0_x64__56jk76mfktdky\nvcplui.exe", GuardVerdict.Allow)]
    [InlineData("NVIDIA App", @"C:\Program Files\NVIDIA Corporation\NVIDIA App\CEF\NVIDIA App.exe", GuardVerdict.Allow)]
    [InlineData("RadeonSoftware", @"C:\Program Files\AMD\CNext\CNext\RadeonSoftware.exe", GuardVerdict.Allow)]
    [InlineData("nvcplui", @"C:\Users\mijoz\AppData\Local\nvcplui.exe", GuardVerdict.KillNotAllowed)]
    [InlineData("msedgewebview2", @"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\msedgewebview2.exe", GuardVerdict.Allow)]
    [InlineData("payload", @"C:\Windows\Temp\payload.exe", GuardVerdict.KillUntrustedLocation)]
    [InlineData("ClubPass.Shell", @"C:\Program Files\ClubPass\ClubPass.Shell.exe", GuardVerdict.Allow)]
    [InlineData("ClubPass.Shell", @"C:\Users\mijoz\AppData\Roaming\ClubPass.Shell.exe", GuardVerdict.KillNotAllowed)]
    [InlineData("unknown", null, GuardVerdict.Allow)]
    public void qattiq_rejim_qarorlari(string name, string? path, GuardVerdict expected) =>
        Assert.Equal(expected, ProcessGuard.Decide(P(name, path), Ctx(Strict)));

    [Fact]
    public void standart_rejimda_faqat_tizim_vositalari_va_qobiqdan_chiqish_yopiladi()
    {
        var standard = PcSecurityPolicy.Default;
        Assert.Equal(GuardVerdict.KillSystemTool, ProcessGuard.Decide(P("cmd", @"C:\Windows\System32\cmd.exe"), Ctx(standard)));
        Assert.Equal(GuardVerdict.Allow, ProcessGuard.Decide(P("chrome", @"C:\Program Files\Google\Chrome\Application\chrome.exe"), Ctx(standard)));
        Assert.Equal(GuardVerdict.Allow, ProcessGuard.Decide(P("tool", @"C:\Users\mijoz\Downloads\tool.exe"), Ctx(standard)));
    }

    [Fact]
    public void ochiq_rejimda_faqat_taqiqlangan_royxat_va_boshqa_sessiyalarga_tegilmaydi()
    {
        var ctx = Ctx(PcSecurityPolicy.Off, new HashSet<string> { "cheatengine" });
        Assert.Equal(GuardVerdict.Allow, ProcessGuard.Decide(P("cmd", @"C:\Windows\System32\cmd.exe"), ctx));
        Assert.Equal(GuardVerdict.KillBlocked, ProcessGuard.Decide(P("CheatEngine", @"C:\x\CheatEngine.exe"), ctx));
        Assert.Equal(GuardVerdict.Allow, ProcessGuard.Decide(P("cmd", @"C:\Windows\System32\cmd.exe", session: 0), Ctx(Strict)));
        Assert.Equal(GuardVerdict.Allow, ProcessGuard.Decide(P("cmd", null), Ctx(Strict) with { UserSessionId = 0 }));
    }

    [Fact]
    public void oyin_ishga_tushirgan_jarayon_ruxsat_oladi_va_launcher_yopilsa_ham_eslab_qolinadi()
    {
        var ctx = Ctx(Strict);
        var launcher = P("steam", @"C:\Program Files (x86)\Steam\steam.exe", pid: 10);
        var game = P("eldenring", @"F:\SteamLibrary\steamapps\common\ELDEN RING\eldenring.exe", pid: 11, parent: 10);
        var helper = P("crashhelper", @"F:\SteamLibrary\x\crashhelper.exe", pid: 12, parent: 11);
        var shellCmd = P("cmd", @"C:\Windows\System32\cmd.exe", pid: 13, parent: 11);
        var fromExplorerChild = P("tool", @"C:\Tools\tool.exe", pid: 14, parent: 15);
        var notepad = P("notepad", @"C:\Windows\System32\notepad.exe", pid: 15);

        var result = ProcessGuard.Evaluate([helper, game, launcher, shellCmd, fromExplorerChild, notepad], ctx, new HashSet<int>(), out var trusted);
        var verdicts = result.ToDictionary(r => r.Process.Pid, r => r.Verdict);
        Assert.Equal(GuardVerdict.Allow, verdicts[11]);
        Assert.Equal(GuardVerdict.Allow, verdicts[12]);
        Assert.Equal(GuardVerdict.KillSystemTool, verdicts[13]); // o'yin bolasi bo'lsa ham
        Assert.Equal(GuardVerdict.KillNotAllowed, verdicts[14]); // Windows dasturi langar emas
        Assert.Equal(new HashSet<int> { 10, 11, 12 }, trusted.ToHashSet());

        // Launcher yopildi — o'yin baribir ishlaydi
        var next = ProcessGuard.Evaluate([game with { ParentPid = 999 }], ctx, trusted, out var trusted2);
        Assert.Equal(GuardVerdict.Allow, next[0].Verdict);
        Assert.Contains(11, trusted2);
    }

    [Fact]
    public void qobiq_ochgan_cmd_va_un_ishga_tushirgan_oyin_ruxsat_olinadi()
    {
        var ctx = Ctx(Strict);
        var shell = P("ClubPass.Shell.exe", @"C:\Program Files\ClubPass\ClubPass.Shell.exe", pid: 10);
        var cmd = P("cmd.exe", @"C:\Windows\System32\cmd.exe", pid: 20, parent: 10);
        var game = P("hl.exe", @"C:\Tools\hl.exe", pid: 30, parent: 20);
        var notepad = P("notepad.exe", @"C:\Windows\System32\notepad.exe", pid: 40);
        var foreignCmd = P("cmd.exe", @"C:\Windows\System32\cmd.exe", pid: 50, parent: 40);
        var fakeCmd = P("cmd.exe", @"C:\Users\mijoz\Downloads\cmd.exe", pid: 60, parent: 10);

        var result = ProcessGuard.Evaluate([shell, cmd, game, notepad, foreignCmd, fakeCmd], ctx, new HashSet<int>(), out var trusted);
        var verdicts = result.ToDictionary(r => r.Process.Pid, r => r.Verdict);
        Assert.Equal(GuardVerdict.Allow, verdicts[10]);
        Assert.Equal(GuardVerdict.Allow, verdicts[20]);
        Assert.Equal(GuardVerdict.Allow, verdicts[30]);
        Assert.Equal(GuardVerdict.KillSystemTool, verdicts[50]);
        Assert.Equal(GuardVerdict.KillSystemTool, verdicts[60]);
        Assert.Contains(20, trusted);
        Assert.Contains(30, trusted);
        Assert.DoesNotContain(50, trusted);
    }

    [Fact]
    public void oyin_papkalari_keng_va_nisbiy_yollardan_olinmaydi()
    {
        var dirs = ProcessGuard.GameDirectories(
            [
                @"D:\Games\CS2\cs2.exe", @"""C:\Riot Games\Riot Client\RiotClientServices.exe""", "steam://rungameid/730",
                @"C:\game.exe", @"C:\Program Files\game.exe", @"C:\Windows\System32\cmd.exe", "game.exe", null,
                @"\\server\share\x.exe", @"\\server\share\games\x\x.exe", "d:/games/cs2/other.exe",
            ],
            [@"C:\Windows\System32", @"C:\Program Files", @"C:\Program Files (x86)", @"C:\Users"]);
        Assert.Equal([@"\\server\share\games\x", @"c:\riot games\riot client", @"d:\games\cs2"], dirs);
    }

    [Theory]
    [InlineData(@"C:\Games\CS2\cs2.exe", @"c:\games", true)]
    [InlineData(@"C:\GamesX\cs2.exe", @"C:\Games", false)]
    [InlineData(@"C:\Games", @"C:\Games", false)]
    [InlineData(@"E:\x.exe", "E:", true)]
    [InlineData(@"E:\x.exe", @"E:\", true)]
    [InlineData(@"\\?\C:\Games\a.exe", @"C:\Games\", true)]
    public void papka_ichidami(string path, string dir, bool expected) =>
        Assert.Equal(expected, ProcessGuard.IsUnder(path, dir));

    [Fact]
    public void siyosat_configdan_olinadi_null_kelsa_saqlanadi_ozgarsa_hodisa()
    {
        var core = new AgentCore(FakeServer.AgentKey, new FakeMonotonic());
        var changes = new List<PcSecurityPolicy>();
        core.SecurityChanged += changes.Add;
        Assert.Equal(PcSecurityPolicy.Default, core.Security);

        core.OnReady(FakeServer.Ready() with
        {
            Config = new AgentConfigPayload(null, PcSecurity: Strict with { AllowedApps = ["Discord.exe", "discord"] }),
        });
        Assert.True(core.Security.AppAllowlist);
        Assert.Equal(["discord"], core.Security.AllowedApps);
        Assert.Single(changes);

        core.OnConfig(new AgentConfigPayload(null, "aurora")); // boshqa sozlama — siyosat qoladi
        core.OnConfig(new AgentConfigPayload(null, PcSecurity: Strict)); // bir xil — hodisa yo'q
        Assert.Single(changes);
        core.OnConfig(new AgentConfigPayload(null, PcSecurity: PcSecurityPolicy.Off));
        Assert.Equal(2, changes.Count);
        Assert.False(core.Security.BlockSystemTools);
    }

    [Fact]
    public void server_json_dan_oqiladi()
    {
        const string json = """
            {"adminPin":null,"pcSecurity":{"blockSystemTools":true,"restrictShell":false,"hideDrives":true,
            "blockUsbStorage":true,"appAllowlist":false,"lockAdminAccounts":false,"allowedApps":["discord"]}}
            """;
        var cfg = JsonSerializer.Deserialize<AgentConfigPayload>(json, Web);
        Assert.NotNull(cfg?.PcSecurity);
        Assert.True(cfg.PcSecurity.BlockUsbStorage);
        Assert.False(cfg.PcSecurity.RestrictShell);
        Assert.Equal(["discord"], cfg.PcSecurity.AllowedApps);
    }
}

public class SecurityStoreTests
{
    [Fact]
    public void saqlanadi_oqiladi_buzilgan_fayl_standartga_qaytadi()
    {
        var dir = Path.Combine(Path.GetTempPath(), "cp-sec-" + Guid.NewGuid().ToString("N"));
        var store = new Config.SecurityStore(Path.Combine(dir, "security.json"));
        try
        {
            Assert.Equal(PcSecurityPolicy.Default, store.Load());
            var strict = new PcSecurityPolicy(true, true, true, true, true, false, ["discord"]);
            store.Save(strict);
            Assert.True(strict.Equivalent(store.Load()));
            File.WriteAllText(store.Path, "{buzuq");
            Assert.Equal(PcSecurityPolicy.Default, store.Load());
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }
}
