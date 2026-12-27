namespace ClubPass.Server;

/// <summary>Papkalar va portlar. Portlar band bo'lib qolmasligi uchun standart 5432/6379 ishlatilmaydi.</summary>
internal sealed record ServerLayout(string InstallDir, string DataDir)
{
    public const int DbPort = 5441;
    public const int CachePort = 6381;
    public const int ApiPort = 4000;
    public const int AdminPort = 3100;

    public static ServerLayout Default() => new(
        Environment.GetEnvironmentVariable("CLUBPASS_SERVER_HOME") ?? AppContext.BaseDirectory,
        Environment.GetEnvironmentVariable("CLUBPASS_SERVER_DATA")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "ClubPassServer"));

    public string SecretsFile => Path.Combine(DataDir, "server.json");
    public string AppData => Path.Combine(DataDir, "app");
    public string Logs => Path.Combine(DataDir, "logs");
    public string Backups => Path.Combine(DataDir, "backups");
    public string Api => Path.Combine(InstallDir, "api");

    public string Tool(params string[] parts) =>
        Path.Combine([InstallDir, .. parts]) + (OperatingSystem.IsWindows() ? ".exe" : "");
}
