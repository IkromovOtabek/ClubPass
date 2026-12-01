// ClubPass DevAgent — Core'ni Windows'siz sinash (macOS/Linux):
//   dotnet run --project tools/ClubPass.DevAgent -- run --key dev-agent-pc-2 [--url http://localhost:4000]
//   dotnet run --project tools/ClubPass.DevAgent -- pair --code ABCD2345 [--url ...]
// stdin: end — sessiyani tugatish, pin <PIN> — texnik rejim, exit — texnik rejimdan chiqish,
//        menu — katalog, order <N> <soni> [cash|wallet] — menyudagi N-mahsulotni buyurtma qilish, q — chiqish
using ClubPass.Core;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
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
var catalog = CatalogPayload.Empty;
conn.CatalogReceived += c =>
{
    catalog = c;
    Console.WriteLine($">>> katalog: {c.Games.Count} o'yin ({string.Join(", ", c.Games.Select(g => g.Name))}), menyu {c.Menu.Sum(m => m.Items.Count)} mahsulot");
};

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
        var items = catalog.Menu.SelectMany(m => m.Items).ToList();
        if (cmd == "menu")
        {
            for (var i = 0; i < items.Count; i++) Console.WriteLine($"  {i + 1}. {items[i].Name} — {Money.FormatSum(Money.ParseTiyin(items[i].Price))}");
        }
        if (cmd.StartsWith("order ", StringComparison.Ordinal))
        {
            var parts = cmd.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length >= 3 && int.TryParse(parts[1], out var n) && int.TryParse(parts[2], out var qty) && n >= 1 && n <= items.Count && core.View.SessionId is { } sid2)
            {
                var pay = parts.Length > 3 && parts[3] == "wallet" ? PayMode.Wallet : PayMode.Cash;
                var ack = await conn.CreateOrderAsync(new OrderCreatePayload(sid2, pay, [new OrderItemInput(items[n - 1].Id, qty)], null));
                Console.WriteLine(ack.Ok ? $"buyurtma: {ack.Order!.Id[..8]} {ack.Order.Status} {Money.FormatSum(Money.ParseTiyin(ack.Order.Total))}" : "buyurtma xatosi: " + ack.Error);
            }
        }
    }
});

try { await run; } catch (OperationCanceledException) { }
return 0;

static string Describe(ShellView v)
{
    var s = $"[{v.Mode}] {(v.Connected ? "online" : "offline")} PC #{v.PcNumber}";
    if (v.QrUrl is not null && v.IsLocked) s += " QR " + v.QrUrl;
    if (v.SessionId is not null)
    {
        s += $" [{v.PayMode}] foydalanildi {Money.FormatDuration(TimeSpan.FromSeconds(v.UsedSeconds ?? 0))}";
        s += v.PayMode == PayMode.Cash
            ? $", to'lanadi {Money.FormatSum(v.TotalChargedTiyin ?? 0)}" + (v.MinutesLeft is { } ml ? $", qoldi ~{ml} daq" : "")
            : $", balans {Money.FormatSum(v.BalanceTiyin ?? 0)}, ~{v.MinutesLeft} daq";
        if (v.Orders.Count > 0) s += $", buyurtmalar: {string.Join("; ", v.Orders.Select(o => o.Status + (o.Paid ? "/to'langan" : "")))}";
    }
    if (v.WarningMinutesLeft is not null) s += $" OGOHLANTIRISH: {v.WarningMinutesLeft} daq";
    if (v.LastEndReason is not null && v.IsLocked) s += " (tugadi: " + v.LastEndReason + ")";
    return s;
}
