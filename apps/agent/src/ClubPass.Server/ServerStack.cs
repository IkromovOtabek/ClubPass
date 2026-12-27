namespace ClubPass.Server;

/// <summary>Bitta jarayon ta'rifi. ReadyPort — shu port ochilgach keyingisi ishga tushadi.</summary>
internal sealed record ProcessSpec(
    string Name, string File, IReadOnlyList<string> Args, string WorkDir,
    IReadOnlyDictionary<string, string> Env, int? ReadyPort = null, bool UsesIp = false);

/// <summary>Klub serveri nimalardan iborat (ishga tushish tartibida)</summary>
internal static class ServerStack
{
    public static string DatabaseUrl(ServerSecrets s) =>
        $"postgresql://clubpass:{s.DbPassword}@127.0.0.1:{ServerLayout.DbPort}/clubpass";

    public static ProcessSpec Cache(ServerLayout l) => new(
        "garnet",
        l.Tool("garnet", "GarnetServer"),
        ["--bind", "127.0.0.1", "--port", $"{ServerLayout.CachePort}", "--lua", "--aof", "--recover",
         "--aof-commit-freq", "1000", "--checkpointdir", Path.Combine(l.DataDir, "garnet"), "--memory", "256m", "--index", "16m"],
        Path.Combine(l.InstallDir, "garnet"),
        new Dictionary<string, string> { ["DOTNET_ROOT"] = Path.Combine(l.InstallDir, "dotnet") },
        ServerLayout.CachePort);

    /// <summary>Sxema yangilanishi — har ishga tushishda (yangi migratsiya bo'lmasa bir necha soniya)</summary>
    public static ProcessSpec Migrate(ServerLayout l, ServerSecrets s) => new(
        "migrate",
        l.Tool("node", "node"),
        [Path.Combine("node_modules", "prisma", "build", "index.js"), "migrate", "deploy"],
        l.Api,
        new Dictionary<string, string> { ["DATABASE_URL"] = DatabaseUrl(s), ["CHECKPOINT_DISABLE"] = "1", ["PRISMA_HIDE_UPDATE_MESSAGE"] = "1" });

    public static ProcessSpec Api(ServerLayout l, ServerSecrets s, string ip) => new(
        "api",
        l.Tool("node", "node"),
        [Path.Combine("dist", "main.js")],
        l.Api,
        new Dictionary<string, string>
        {
            ["NODE_ENV"] = "production",
            ["NO_COLOR"] = "1", // logda rang belgilari bo'lmasin
            ["OFFLINE_MODE"] = "true",
            ["API_PORT"] = $"{ServerLayout.ApiPort}",
            ["LOCAL_DATA_DIR"] = l.AppData,
            ["LOCAL_SERVER_URL"] = $"http://{ip}:{ServerLayout.ApiPort}",
            ["DATABASE_URL"] = DatabaseUrl(s),
            ["REDIS_URL"] = $"redis://127.0.0.1:{ServerLayout.CachePort}",
            ["JWT_SECRET"] = s.JwtSecret,
            ["TELEGRAM_BOT_TOKEN"] = s.BotToken,
            // Panel so'rovlari bitta proksidan keladi (IP umumiy); hisob bo'yicha blok alohida ishlaydi
            ["AUTH_THROTTLE_LIMIT"] = "30",
            ["MEDIA_AUTH_SECRET"] = s.MediaSecret,
            ["MEDIA_PUBLISH_URL"] = $"rtsp://{ip}:8554",
            ["AGENT_DOWNLOAD_FILE"] = Path.Combine(l.InstallDir, "agent", "ClubPassAgent-win-x64.zip"),
        },
        ServerLayout.ApiPort,
        UsesIp: true);

    public static ProcessSpec Admin(ServerLayout l) => new(
        "admin",
        l.Tool("node", "node"),
        ["server.js"],
        Path.Combine(l.InstallDir, "admin", "apps", "admin"),
        new Dictionary<string, string>
        {
            ["NODE_ENV"] = "production",
            // Tashqaridan faqat HTTPS (Caddy) orqali
            ["HOSTNAME"] = "127.0.0.1",
            ["PORT"] = $"{ServerLayout.AdminPort}",
            ["NEXT_TELEMETRY_DISABLED"] = "1",
        },
        ServerLayout.AdminPort);

    public static ProcessSpec Caddy(ServerLayout l, string ip) => new(
        "caddy",
        l.Tool("caddy", "caddy"),
        ["run", "--config", Path.Combine(l.InstallDir, "caddy", "Caddyfile"), "--adapter", "caddyfile"],
        Path.Combine(l.InstallDir, "caddy"),
        new Dictionary<string, string>
        {
            ["SERVER_IP"] = ip,
            // Caddyfile'da teskari chiziq maxsus belgi
            ["CADDY_DATA"] = Path.Combine(l.DataDir, "caddy").Replace('\\', '/'),
        },
        UsesIp: true);

    public static ProcessSpec Media(ServerLayout l, ServerSecrets s, string ip) => new(
        "mediamtx",
        l.Tool("mediamtx", "mediamtx"),
        [Path.Combine(l.InstallDir, "mediamtx", "mediamtx.yml")],
        Path.Combine(l.InstallDir, "mediamtx"),
        new Dictionary<string, string>
        {
            ["MTX_AUTHHTTPADDRESS"] = $"http://127.0.0.1:{ServerLayout.ApiPort}/media/auth?secret={s.MediaSecret}",
            ["MTX_WEBRTCADDRESS"] = "127.0.0.1:8889",
            ["MTX_WEBRTCADDITIONALHOSTS"] = ip,
        },
        UsesIp: true);
}
