// ClubPass glavniy kompyuteri (klub ichidagi server).
//   ClubPass.Server.exe                  — Windows xizmati (yoki konsolda, debug)
//   ClubPass.Server.exe init             — sirlarni yaratadi, baza parolini chiqaradi (install.ps1 uchun)
//   ClubPass.Server.exe ip               — aniqlangan lokal IP
//   ClubPass.Server.exe backup           — hozir zaxira olish
//   ClubPass.Server.exe restore <zip>    — zaxiradan tiklash (xizmat to'xtatilgan holda; restore.ps1 chaqiradi)
using System.Runtime.Versioning;
using ClubPass.Server;

var layout = ServerLayout.Default();
// Natija stdout'da, loglar stderr'da — skriptlar natijani o'qiydi
using var console = LoggerFactory.Create(b => b
    .AddSimpleConsole(o => o.SingleLine = true)
    .AddConsole(o => o.LogToStandardErrorThreshold = LogLevel.Trace));
var log = console.CreateLogger("ClubPass");

try
{
    switch (args.FirstOrDefault())
    {
        case "init":
            Console.WriteLine(ServerSecrets.LoadOrCreate(layout.SecretsFile).DbPassword);
            return 0;
        case "ip":
            Console.WriteLine(LanAddress.Detect() ?? "");
            return 0;
        case "backup":
            Console.WriteLine(await new BackupService(layout, log).CreateAsync(default));
            return 0;
        case "restore" when args.Length > 1:
            await new BackupService(layout, log).RestoreAsync(Path.GetFullPath(args[1]), default);
            Console.WriteLine("Tiklandi");
            return 0;
    }
}
catch (Exception e)
{
    Console.Error.WriteLine(e.Message);
    return 1;
}

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(o => o.ServiceName = "ClubPassServer");
if (OperatingSystem.IsWindows()) UseEventLog(builder.Logging);
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(25));
builder.Services.AddSingleton(layout);
builder.Services.AddHostedService<ServerWorker>();
await builder.Build().RunAsync();
return 0;

[SupportedOSPlatform("windows")]
static void UseEventLog(ILoggingBuilder logging) => 
    logging.AddEventLog(new Microsoft.Extensions.Logging.EventLog.EventLogSettings { SourceName = "ClubPassServer" });
