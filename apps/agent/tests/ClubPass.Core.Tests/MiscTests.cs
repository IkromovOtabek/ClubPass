using System.IO.Pipes;
using System.Text.RegularExpressions;
using ClubPass.Core.Config;
using ClubPass.Core.Ipc;
using ClubPass.Core.Processes;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Core.Tests;

public partial class ProtocolParityTests
{
    /// <summary>WS hodisa nomlari packages/shared/src/ws-events.ts bilan bir xil bo'lishi shart.</summary>
    [Theory]
    [InlineData("ServerToAgentEvent", typeof(ServerToAgent))]
    [InlineData("AgentToServerEvent", typeof(AgentToServer))]
    public void hodisa_nomlari_shared_bilan_mos(string tsConst, Type csType)
    {
        var ts = File.ReadAllText(Path.Combine(RepoRoot(), "packages", "shared", "src", "ws-events.ts"));
        var block = Regex.Match(ts, "export const " + tsConst + @" = \{(?<body>.*?)\} as const", RegexOptions.Singleline)
            .Groups["body"].Value;
        var fromTs = EntryRegex().Matches(block).ToDictionary(m => m.Groups[1].Value, m => m.Groups[2].Value);
        var fromCs = csType.GetFields().ToDictionary(f => f.Name, f => (string)f.GetRawConstantValue()!);
        Assert.NotEmpty(fromTs);
        Assert.Equal(fromTs.OrderBy(p => p.Key), fromCs.OrderBy(p => p.Key));
    }

    [Fact]
    public void heartbeat_va_namespace_shared_bilan_mos()
    {
        var ts = File.ReadAllText(Path.Combine(RepoRoot(), "packages", "shared", "src", "ws-events.ts"));
        Assert.Contains("AGENT_HEARTBEAT_SEC = " + AgentProtocol.HeartbeatSec + ";", ts, StringComparison.Ordinal);
        Assert.Contains("Agent: '" + AgentProtocol.Namespace + "'", ts, StringComparison.Ordinal);
    }

    [GeneratedRegex(@"(\w+): '([\w.]+)'")]
    private static partial Regex EntryRegex();

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "pnpm-workspace.yaml"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Repo ildizi topilmadi");
    }
}

public class MoneyTests
{
    [Theory]
    [InlineData(5_233_338L, "52 333,38 so'm")]
    [InlineData(1_000_000L, "10 000 so'm")]
    [InlineData(0L, "0 so'm")]
    [InlineData(-250L, "−2,50 so'm")]
    public void summa_formatSum_kabi_korinadi(long tiyin, string expected) =>
        Assert.Equal(expected, Money.FormatSum(tiyin));

    [Fact]
    public void davomiylik()
    {
        Assert.Equal("01:15", Money.FormatDuration(TimeSpan.FromSeconds(75)));
        Assert.Equal("1:02:05", Money.FormatDuration(TimeSpan.FromSeconds(3725)));
        Assert.Equal("00:00", Money.FormatDuration(TimeSpan.FromSeconds(-5)));
    }
}

public class ProcessPolicyTests
{
    [Fact]
    public void faqat_foydalanuvchi_sessiyasidagi_ruxsat_etilmagan_jarayonlar_yopiladi()
    {
        Assert.True(ProcessPolicy.ShouldKill("cs2", 2, 2));
        Assert.True(ProcessPolicy.ShouldKill("steam.exe", 2, 2));
        Assert.False(ProcessPolicy.ShouldKill("explorer", 2, 2));
        Assert.False(ProcessPolicy.ShouldKill("EXPLORER.EXE", 2, 2));
        Assert.False(ProcessPolicy.ShouldKill("ClubPass.Shell", 2, 2));
        Assert.False(ProcessPolicy.ShouldKill("cs2", 0, 2)); // tizim sessiyasi
        Assert.False(ProcessPolicy.ShouldKill("cs2", 2, 0));
        Assert.False(ProcessPolicy.ShouldKill("discord", 2, 2, ["Discord"]));
    }
}

public class SettingsStoreTests
{
    [Fact]
    public void kalit_faylga_ochiq_yozilmaydi_va_qayta_oqiladi()
    {
        var dir = Directory.CreateTempSubdirectory("clubpass-test");
        try
        {
            var store = new SettingsStore(Path.Combine(dir.FullName, "agent.json"), new ReversingProtector());
            store.Save(new AgentSettings { ServerUrl = "https://api.example.uz", AgentKey = "cpa_secret", PcNumber = 3 });
            var raw = File.ReadAllText(store.Path);
            Assert.DoesNotContain("cpa_secret", raw, StringComparison.Ordinal);
            var loaded = store.Load()!;
            Assert.Equal("cpa_secret", loaded.AgentKey);
            Assert.Equal(3, loaded.PcNumber);
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    private sealed class ReversingProtector : ISecretProtector
    {
        public string Protect(string plain) => new(plain.Reverse().ToArray());

        public string Unprotect(string protectedValue) => new(protectedValue.Reverse().ToArray());
    }
}

public class IpcTests
{
    [Fact]
    public async Task named_pipe_orqali_view_va_buyruq_almashinadi()
    {
        var name = "clubpass-test-" + Guid.NewGuid().ToString("N")[..8];
        await using var server = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
        await using var client = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
        await Task.WhenAll(server.WaitForConnectionAsync(), client.ConnectAsync());

        await using var service = new IpcChannel(server);
        await using var shell = new IpcChannel(client);

        await service.SendAsync(ServiceMessage.View, new ShellView { Mode = ShellMode.InSession, PcNumber = 4, BalanceTiyin = 900 });
        var got = await shell.ReceiveAsync();
        Assert.Equal(ServiceMessage.View, got!.Type);
        var view = IpcChannel.Read<ShellView>(got)!;
        Assert.Equal(ShellMode.InSession, view.Mode);
        Assert.Equal(900, view.BalanceTiyin);

        await shell.SendAsync(ShellMessage.TechModeEnter, new TechModeEnterData("4821"));
        await shell.SendAsync(ShellMessage.EndSession);
        var pin = await service.ReceiveAsync();
        Assert.Equal("4821", IpcChannel.Read<TechModeEnterData>(pin!)!.Pin);
        Assert.Equal(ShellMessage.EndSession, (await service.ReceiveAsync())!.Type);

        await shell.DisposeAsync();
        Assert.Null(await service.ReceiveAsync()); // ulanish yopildi
    }
}
