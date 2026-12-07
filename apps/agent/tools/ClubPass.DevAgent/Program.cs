// ClubPass DevAgent — Core'ni Windows'siz sinash (macOS/Linux):
//   dotnet run --project tools/ClubPass.DevAgent -- run --key dev-agent-pc-2 [--url http://localhost:4000]
//   dotnet run --project tools/ClubPass.DevAgent -- pair --code ABCD2345 [--url ...]
//   dotnet run --project tools/ClubPass.DevAgent -- enroll [--server URL] [--token cpe_...] [--new]
//       — admin tasdig'i bilan ulash: identifikator ~/.clubpass-devagent/agent.json'da saqlanadi
//         (--new — yangisini yaratish), ulanish kodi konsolda; tasdiqlangach `run` kabi davom etadi
//   dotnet run --project tools/ClubPass.DevAgent -- info      — kompyuter ma'lumoti (agent.info JSON)
//   dotnet run --project tools/ClubPass.DevAgent -- lan-scan  — LAN skaneri (pc.lanScan natijasi)
// stdin: end — sessiyani tugatish, pin <PIN> — texnik rejim, exit — texnik rejimdan chiqish,
//        menu — katalog, order <N> <soni> [cash|wallet] — menyudagi N-mahsulotni buyurtma qilish, q — chiqish
using System.Text.Json;
using ClubPass.Core;
using ClubPass.Core.Config;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;
using ClubPass.Core.Time;
using Microsoft.Extensions.Logging;

string? Arg(string name) => args.SkipWhile(a => a != "--" + name).Skip(1).FirstOrDefault();
var url = (Arg("server") ?? Arg("url") ?? "http://localhost:4000").TrimEnd('/');
using var loggerFactory = LoggerFactory.Create(b => b.AddSimpleConsole(o => { o.SingleLine = true; o.TimestampFormat = "HH:mm:ss "; }));
var log = loggerFactory.CreateLogger("agent");
var pretty = new JsonSerializerOptions(ProtocolJson.Options) { WriteIndented = true };

if (args.FirstOrDefault() == "info")
{
    Console.WriteLine(JsonSerializer.Serialize(DeviceInfoCollector.Collect("dev"), pretty));
    return 0;
}

if (args.FirstOrDefault() == "lan-scan")
{
    var sw = System.Diagnostics.Stopwatch.StartNew();
    var result = await LanScanner.ScanAsync(Guid.NewGuid().ToString());
    Console.WriteLine(JsonSerializer.Serialize(result, pretty));
    Console.WriteLine($"{result.Devices.Count} qurilma, {sw.ElapsedMilliseconds} ms");
    return 0;
}

string? key = Arg("key");
if (args.FirstOrDefault() == "enroll")
{
    key = await EnrollAsync();
    if (key is null) return 1;
}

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

if (args.FirstOrDefault() is not ("run" or "enroll") || key is null)
{
    Console.Error.WriteLine("Foydalanish: run --key <agentKey> [--url URL] | pair --code <KOD> [--url URL] | enroll [--server URL] [--token T] [--new] | info | lan-scan");
    return 1;
}
var core = new AgentCore(key, new StopwatchClock());
core.ViewChanged += v => Console.WriteLine(Describe(v));
core.Effect += e => Console.WriteLine(">>> effekt: " + e);
var conn = new AgentConnection(url, key, core, log, "dev");
var catalog = CatalogPayload.Empty;
conn.CatalogReceived += c =>
{
    catalog = c;
    Console.WriteLine($">>> katalog: {c.Games.Count} o'yin ({string.Join(", ", c.Games.Select(g => g.Name))}), menyu {c.Menu.Sum(m => m.Items.Count)} mahsulot, yangilik {c.News?.Count ?? 0}");
    foreach (var n in c.News ?? []) Console.WriteLine($"    • {n.Title}: {n.Body}");
};
core.ChatChanged += c => Console.WriteLine($">>> chat: {c.Messages.Count} xabar, o'qilmagan {c.Unread}" +
    (c.Messages.Count > 0 ? $" — oxirgisi [{c.Messages[^1].Sender}] {c.Messages[^1].Body}" : ""));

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
        if (cmd.StartsWith("code ", StringComparison.Ordinal))
        {
            var ack = await conn.CodeLoginAsync(CodeLogin.Normalize(cmd[5..]));
            Console.WriteLine($"kod: {CodeLogin.Classify(ack)} {ack.Error}");
        }
        if (cmd is "chat" or "call" || cmd.StartsWith("chat ", StringComparison.Ordinal))
        {
            var ack = cmd == "chat" ? await conn.ChatHistoryAsync()
                : cmd == "call" ? await conn.ChatSendAsync(null, true)
                : await conn.ChatSendAsync(cmd[5..], false);
            Console.WriteLine($"chat: ok={ack.Ok} {ack.Status} {ack.Error}");
        }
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

// Ulash: identifikator saqlanadi; kalit kelgach darhol yoziladi va `run` oqimiga o'tiladi
async Task<string?> EnrollAsync()
{
    var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".clubpass-devagent");
    var store = new SettingsStore(Path.Combine(dir, "agent.json"), new PlainProtector());
    AgentSettings? saved = null;
    try { saved = store.Load(); } catch (Exception e) when (e is IOException or InvalidDataException or JsonException) { }
    var token = Arg("token");
    if (saved is not null && saved.ServerUrl == url && saved.HasAgentKey && !args.Contains("--new"))
    {
        Console.WriteLine($"Avval ulangan: PC #{saved.PcNumber} ({saved.ClubName}) — {store.Path}");
        return saved.AgentKey;
    }
    var settings = saved is not null && saved.ServerUrl == url && saved.HasDeviceIdentity && !args.Contains("--new") && token == saved.EnrollToken
        ? saved
        : new AgentSettings { ServerUrl = url, EnrollToken = token }.WithNewDeviceIdentity();
    store.Save(settings);
    Console.WriteLine($"Qurilma: {settings.DeviceId} ({store.Path})");

    using var client = new EnrollmentClient(url);
    var runner = new EnrollmentRunner(
        client,
        new EnrollIdentity(settings.DeviceId!, settings.DeviceSecret, settings.EnrollToken),
        () => DeviceInfoCollector.Collect("dev"),
        () =>
        {
            settings = settings.WithNewDeviceIdentity();
            store.Save(settings);
            return new EnrollIdentity(settings.DeviceId!, settings.DeviceSecret, settings.EnrollToken);
        },
        loggerFactory.CreateLogger("enroll"));
    string? lastLine = null;
    runner.Progress += p =>
    {
        var st = p.State;
        var line = st is null
            ? "server javob bermayapti: " + p.Error
            : st.Status switch
            {
                EnrollmentStatus.Unclaimed => $"[UNCLAIMED] ULANISH KODI: {st.ClaimCode} (amal qiladi {st.ClaimExpiresAt?.ToLocalTime():HH:mm} gacha) — Admin panel → Kompyuter qo'shish → «Kod bilan ulash»",
                EnrollmentStatus.Pending => $"[PENDING] {st.ClubName}: admin tasdiqlashini kuting",
                EnrollmentStatus.Rejected => "[REJECTED] Ulanish rad etildi — administratorga murojaat qiling",
                _ => $"[{st.Status}] PC #{st.PcNumber} ({st.ClubName})",
            } + (p.Online ? "" : " (aloqa yo'q: " + p.Error + ")");
        if (line != lastLine) Console.WriteLine(line);
        lastLine = line;
    };
    using var cts = new CancellationTokenSource();
    ConsoleCancelEventHandler onCancel = (_, e) => { e.Cancel = true; cts.Cancel(); };
    Console.CancelKeyPress += onCancel;
    try
    {
        var approved = await runner.RunAsync(cts.Token);
        settings = settings with
        {
            AgentKey = approved.AgentKey!,
            PcId = approved.PcId,
            PcNumber = approved.PcNumber,
            ClubName = approved.ClubName,
            EnrollToken = null,
        };
        store.Save(settings);
        Console.WriteLine($"Ulandi: PC #{approved.PcNumber} ({approved.ClubName}) — kalit saqlandi");
        return approved.AgentKey;
    }
    catch (OperationCanceledException)
    {
        return null;
    }
    finally
    {
        Console.CancelKeyPress -= onCancel;
    }
}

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
