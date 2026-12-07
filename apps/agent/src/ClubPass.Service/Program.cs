// ClubPass agent xizmati.
//   ClubPass.Service.exe                                   — xizmat sifatida (yoki konsolda, debug)
//   ClubPass.Service.exe pair --server <URL> --code <KOD>  — ro'yxatdan o'tish (installer chaqiradi)
//   ClubPass.Service.exe enroll --server <URL> [--token cpe_...]
//                                                          — admin tasdig'i bilan ulash: token bilan so'rov
//                                                            "Yangi kompyuterlar"ga tushadi; tokensiz ekranda
//                                                            ulanish kodi chiqadi (xizmat kutadi)
//   ClubPass.Service.exe cleanup                           — o'chirishda tizim siyosatlarini qaytarish
//   ClubPass.Service.exe health                            — versiya va sichqoncha/klaviatura tekshiruvi
using System.Security.Cryptography;
using System.Text;
using ClubPass.Core.Config;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
using ClubPass.Service;

var store = new SettingsStore(Paths.SettingsFile, new DpapiProtector());

switch (args.FirstOrDefault())
{
    case "pair":
        return await PairAsync(args, store);
    case "enroll":
        return await EnrollAsync(args, store);
    case "health":
        Console.WriteLine("ClubPass agent " + typeof(HealthProbe).Assembly.GetName().Version?.ToString(3));
        Console.WriteLine(HealthProbe.Diagnose());
        return 0;
    case "cleanup":
        SystemPolicy.RemoveAllUserPolicies();
        Console.WriteLine("Tizim siyosatlari olib tashlandi");
        return 0;
}

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(o => o.ServiceName = "ClubPass");
builder.Logging.AddEventLog(o => o.SourceName = "ClubPass");
builder.Services.AddSingleton(store);
builder.Services.AddSingleton(new SecurityStore(Paths.SecurityFile));
builder.Services.AddSingleton<SystemPolicy>();
builder.Services.AddSingleton<AppGuard>();
builder.Services.AddSingleton<HealthProbe>();
builder.Services.AddSingleton<HardwareInfo>();
builder.Services.AddSingleton<ShellWatchdog>();
builder.Services.AddSingleton<ShellPipeServer>();
builder.Services.AddHostedService<AgentWorker>();
await builder.Build().RunAsync();
return 0;

static async Task<int> PairAsync(string[] args, SettingsStore store)
{
    string? Arg(string name) => args.SkipWhile(a => a != "--" + name).Skip(1).FirstOrDefault();
    var server = Arg("server");
    var code = Arg("code");
    if (string.IsNullOrWhiteSpace(server) || string.IsNullOrWhiteSpace(code))
    {
        Console.Error.WriteLine("Foydalanish: pair --server <URL> --code <KOD>");
        return 2;
    }
    try
    {
        var r = await PairingClient.PairAsync(server, code, Environment.MachineName);
        var previous = SafeLoad(store);
        store.Save(new AgentSettings
        {
            ServerUrl = server.TrimEnd('/'),
            AgentKey = r.AgentKey,
            PcId = r.PcId,
            PcNumber = r.PcNumber,
            ClubName = r.ClubName,
            KeepProcesses = previous?.KeepProcesses,
        });
        Console.WriteLine($"Ro'yxatdan o'tdi: PC #{r.PcNumber} ({r.ClubName})");
        return 0;
    }
    catch (PairingException e)
    {
        Console.Error.WriteLine(e.Message);
        return 1;
    }
}

// Sozlamani saqlaydi (yangi qurilma identifikatori bilan; eski kalit bekor) va birinchi `agent/enroll`
// so'rovini yuboradi — token noto'g'ri bo'lsa shu yerda xato chiqadi. Kutishni xizmat o'zi bajaradi.
static async Task<int> EnrollAsync(string[] args, SettingsStore store)
{
    string? Arg(string name) => args.SkipWhile(a => a != "--" + name).Skip(1).FirstOrDefault();
    var server = Arg("server")?.Trim().TrimEnd('/');
    var token = Arg("token")?.Trim();
    if (string.IsNullOrEmpty(token)) token = null;
    if (string.IsNullOrWhiteSpace(server) || !Uri.TryCreate(server, UriKind.Absolute, out _))
    {
        Console.Error.WriteLine("Foydalanish: enroll --server <URL> [--token cpe_...]");
        return 2;
    }
    if (token is not null && !token.StartsWith(EnrollmentProtocol.TokenPrefix, StringComparison.Ordinal))
    {
        Console.Error.WriteLine("Token \"" + EnrollmentProtocol.TokenPrefix + "\" bilan boshlanishi kerak — admin paneldan nusxa oling");
        return 2;
    }

    var previous = SafeLoad(store);
    var settings = new AgentSettings
    {
        ServerUrl = server,
        EnrollToken = token,
        KeepProcesses = previous?.KeepProcesses,
    }.WithNewDeviceIdentity();

    try
    {
        using var client = new EnrollmentClient(server);
        var state = await client.EnrollAsync(new AgentEnrollRequest(
            settings.DeviceId!, settings.DeviceSecret, token, DeviceInfoCollector.Collect()));
        if (state.Status == EnrollmentStatus.Approved && !string.IsNullOrEmpty(state.AgentKey))
        {
            settings = settings with
            {
                AgentKey = state.AgentKey,
                PcId = state.PcId,
                PcNumber = state.PcNumber,
                ClubName = state.ClubName,
            };
        }
        store.Save(settings);
        Console.WriteLine(state.Status switch
        {
            EnrollmentStatus.Unclaimed =>
                $"Ulanish kodi: {state.ClaimCode}. Admin panel → Kompyuter qo'shish → «Kod bilan ulash» ga kiriting (kod kompyuter ekranida ham chiqadi)",
            EnrollmentStatus.Pending =>
                $"So'rov yuborildi ({state.ClubName}). Admin panelda «Yangi kompyuterlar» bo'limida tasdiqlang",
            EnrollmentStatus.Approved => $"Ulandi: PC #{state.PcNumber} ({state.ClubName})",
            _ => "Ulanish rad etilgan — administratorga murojaat qiling",
        });
        return 0;
    }
    catch (EnrollmentException e)
    {
        Console.Error.WriteLine(e.Kind == EnrollmentError.Rejected && token is null
            ? "Server so'rovni qabul qilmadi — server manzili va versiyasini tekshiring"
            : e.Message);
        return 1;
    }
}

static AgentSettings? SafeLoad(SettingsStore store)
{
    try
    {
        return store.Load();
    }
    catch (Exception)
    {
        return null;
    }
}

namespace ClubPass.Service
{
    internal static class Paths
    {
        public static string DataDir =>
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "ClubPass");

        public static string SettingsFile => Path.Combine(DataDir, "agent.json");

        public static string SecurityFile => Path.Combine(DataDir, "security.json");
    }

    /// <summary>Agent kaliti DPAPI (LocalMachine) bilan shifrlanadi; fayl ACL'i — faqat SYSTEM va adminlar.</summary>
    internal sealed class DpapiProtector : ISecretProtector
    {
        private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("ClubPass.Agent.v1");

        public string Protect(string plain) =>
            "dpapi:" + Convert.ToBase64String(
                ProtectedData.Protect(Encoding.UTF8.GetBytes(plain), Entropy, DataProtectionScope.LocalMachine));

        public string Unprotect(string protectedValue)
        {
            if (!protectedValue.StartsWith("dpapi:", StringComparison.Ordinal))
                throw new InvalidOperationException("Kalit DPAPI bilan shifrlanmagan");
            return Encoding.UTF8.GetString(ProtectedData.Unprotect(
                Convert.FromBase64String(protectedValue["dpapi:".Length..]), Entropy, DataProtectionScope.LocalMachine));
        }
    }
}
