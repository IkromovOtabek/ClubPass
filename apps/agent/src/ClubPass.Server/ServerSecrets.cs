using System.Security.Cryptography;
using System.Text.Json;

namespace ClubPass.Server;

/// <summary>O'rnatishda bir marta yaratiladigan sirlar (`server.json`; ACL — faqat SYSTEM va administratorlar)</summary>
internal sealed record ServerSecrets(string DbPassword, string JwtSecret, string BotToken, string MediaSecret)
{
    /// <summary>Zaxira nusxasi qo'shimcha yoziladigan papka (masalan, USB disk) — ixtiyoriy</summary>
    public string? BackupCopyDir { get; init; }

    /// <summary>Bir nechta tarmoq kartasi bo'lsa — kompyuterlar ulanadigan IP; bo'sh — avtomatik</summary>
    public string? ServerIp { get; init; }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    private static string Secret() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

    public static ServerSecrets LoadOrCreate(string file)
    {
        if (File.Exists(file)) return Load(file);
        // Telegram lokal serverda o'chiq; token tasodifiy — mijoz imzosini soxtalashtirib bo'lmasin
        var created = new ServerSecrets(Secret(), Secret(), "0:" + Secret(), Secret());
        Save(file, created);
        return created;
    }

    public static void Save(string file, ServerSecrets secrets)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var tmp = file + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(secrets, Json));
        File.Move(tmp, file, overwrite: true);
    }

    public static ServerSecrets Load(string file) =>
        JsonSerializer.Deserialize<ServerSecrets>(File.ReadAllText(file), Json)
        ?? throw new InvalidDataException(file + " buzilgan");
}
