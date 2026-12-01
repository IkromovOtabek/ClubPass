// ClubPass DevAgent — Core'ni Windows'siz sinash (macOS/Linux):
//   dotnet run --project tools/ClubPass.DevAgent -- run --key dev-agent-pc-2 [--url http://localhost:4000]
//   dotnet run --project tools/ClubPass.DevAgent -- pair --code ABCD2345 [--url ...]
// stdin: end — sessiyani tugatish, pin <PIN> — texnik rejim, exit — texnik rejimdan chiqish, q — chiqish
using ClubPass.Core;
using ClubPass.Core.Net;
using ClubPass.Core.State;
using ClubPass.Core.Time;
using Microsoft.Extensions.Logging;

string? Arg(string name) => args.SkipWhile(a => a != "--" + name).Skip(1).FirstOrDefault();
var url = Arg("url") ?? "http://localhost:4000";

if (args.FirstOrDefault() == "pair")
{
    try
    {
        var r = await PairingClient.PairAsync(url, Arg("code") ?? "", Environment.MachineName);
        Console.WriteLine($"Ro'yxatdan o'tdi: PC #{r.PcNumber} ({r.ClubName}), agentKey: {r.AgentKey}");
        return 0;
    }
    catch (PairingException e)
    {
        Console.Error.WriteLine(e.Message);
        return 1;
    }
}

var key = Arg("key");
if (args.FirstOrDefault() != "run" || key is null)
{
    Console.Error.WriteLine("Foydalanish: run --key <agentKey> [--url URL] | pair --code <KOD> [--url URL]");
    return 1;
}

using var loggerFactory = LoggerFactory.Create(b => b.AddSimpleConsole(o => { o.SingleLine = true; o.TimestampFormat = "HH:mm:ss "; }));
var log = loggerFactory.CreateLogger("agent");
var core = new AgentCore(key, new StopwatchClock());
core.ViewChanged += v => Console.WriteLine(Describe(v));
core.Effect += e => Console.WriteLine(">>> effekt: " + e);
var conn = new AgentConnection(url, key, core, log, "dev");

using var cts = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
var run = conn.RunAsync(cts.Token);
using var ticker = new PeriodicTimer(TimeSpan.FromSeconds(1));
_ = Task.Run(async () => { while (await ticker.WaitForNextTickAsync(cts.Token)) core.Tick(); });

_ = Task.Run(async () =>
{
    while (Console.ReadLine() is { } line)
    {
        var cmd = line.Trim();
        if (cmd == "q") { cts.Cancel(); break; }
        if (cmd == "end" && core.SessionToEnd() is { } sid) Console.WriteLine("endRequest: " + await conn.RequestEndAsync(sid));
        if (cmd.StartsWith("pin ", StringComparison.Ordinal)) Console.WriteLine("PIN: " + core.EnterTechMode(cmd[4..].Trim()));
        if (cmd == "exit") core.ExitTechMode();
    }
});

try { await run; } catch (OperationCanceledException) { }
return 0;

static string Describe(ShellView v)
{
    var s = $"[{v.Mode}] {(v.Connected ? "online" : "offline")} PC #{v.PcNumber}";
    if (v.QrUrl is not null && v.IsLocked) s += " QR " + v.QrUrl;
    if (v.SessionId is not null)
        s += $" qoldi {Money.FormatDuration(TimeSpan.FromSeconds(v.PaidSecondsLeft ?? 0))}, balans {Money.FormatSum(v.BalanceTiyin ?? 0)}, ~{v.MinutesLeft} daq";
    if (v.WarningMinutesLeft is not null) s += $" OGOHLANTIRISH: {v.WarningMinutesLeft} daq";
    if (v.LastEndReason is not null && v.IsLocked) s += " (tugadi: " + v.LastEndReason + ")";
    return s;
}
