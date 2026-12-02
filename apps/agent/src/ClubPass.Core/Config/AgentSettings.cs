using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ClubPass.Core.Config;

/// <summary>Agent sozlamalari (ProgramData\ClubPass\agent.json). Kalit shifrlangan holda saqlanadi.</summary>
public sealed record AgentSettings
{
    public required string ServerUrl { get; init; }

    /// <summary>Ochiq ko'rinishdagi kalit — faqat xotirada; faylga <see cref="ISecretProtector"/> bilan yoziladi</summary>
    [JsonIgnore]
    public string AgentKey { get; init; } = "";

    public string? ProtectedAgentKey { get; init; }

    public string? PcId { get; init; }
    public int? PcNumber { get; init; }
    public string? ClubName { get; init; }

    /// <summary>
    /// Sessiya tugaganda yopilmaydigan jarayonlar (ruxsat etilgan ro'yxat). Qolgan foydalanuvchi
    /// jarayonlari yopiladi. Bo'sh bo'lsa — <see cref="Processes.ProcessPolicy.DefaultAllowList"/>.
    /// </summary>
    public string[]? KeepProcesses { get; init; }

    /// <summary>Ulash (enrollment) uchun qurilma identifikatori — bir marta yaratiladi</summary>
    public string? DeviceId { get; init; }

    /// <summary>Qurilma siri — faqat xotirada; faylga shifrlangan holda yoziladi</summary>
    [JsonIgnore]
    public string DeviceSecret { get; init; } = "";

    public string? ProtectedDeviceSecret { get; init; }

    /// <summary>Klub o'rnatish tokeni (`cpe_...`) — faqat xotirada; null — ulanish kodi rejimi</summary>
    [JsonIgnore]
    public string? EnrollToken { get; init; }

    public string? ProtectedEnrollToken { get; init; }

    [JsonIgnore]
    public bool HasAgentKey => !string.IsNullOrEmpty(AgentKey);

    [JsonIgnore]
    public bool HasDeviceIdentity => !string.IsNullOrEmpty(DeviceId) && !string.IsNullOrEmpty(DeviceSecret);

    /// <summary>Yangi qurilma identifikatori: Guid va 48 baytlik tasodifiy sir (base64url, 64 belgi)</summary>
    public AgentSettings WithNewDeviceIdentity() => this with
    {
        DeviceId = Guid.NewGuid().ToString("D"),
        DeviceSecret = Base64Url(RandomNumberGenerator.GetBytes(48)),
    };

    private static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

/// <summary>Sirni shifrlash: Windows'da DPAPI (LocalMachine), dev'da ochiq.</summary>
public interface ISecretProtector
{
    string Protect(string plain);
    string Unprotect(string protectedValue);
}

public sealed class PlainProtector : ISecretProtector
{
    public string Protect(string plain) => "plain:" + plain;

    public string Unprotect(string protectedValue) =>
        protectedValue.StartsWith("plain:", StringComparison.Ordinal)
            ? protectedValue["plain:".Length..]
            : throw new InvalidOperationException("Kalit boshqa usulda shifrlangan");
}

public sealed class SettingsStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private readonly string _path;
    private readonly ISecretProtector _protector;

    public SettingsStore(string path, ISecretProtector protector)
    {
        _path = path;
        _protector = protector;
    }

    public string Path => _path;

    public AgentSettings? Load()
    {
        if (!File.Exists(_path)) return null;
        var s = JsonSerializer.Deserialize<AgentSettings>(File.ReadAllText(_path), Json)
            ?? throw new InvalidDataException("agent.json bo'sh");
        var hasKey = !string.IsNullOrEmpty(s.ProtectedAgentKey);
        var hasIdentity = !string.IsNullOrEmpty(s.DeviceId) && !string.IsNullOrEmpty(s.ProtectedDeviceSecret);
        // Kalit yo'q, lekin qurilma identifikatori bor — agent ulanishni (admin tasdig'ini) kutmoqda
        if (!hasKey && !hasIdentity) throw new InvalidDataException("agent.json'da kalit yo'q");
        return s with
        {
            AgentKey = hasKey ? _protector.Unprotect(s.ProtectedAgentKey!) : "",
            DeviceSecret = hasIdentity ? _protector.Unprotect(s.ProtectedDeviceSecret!) : "",
            EnrollToken = string.IsNullOrEmpty(s.ProtectedEnrollToken) ? null : _protector.Unprotect(s.ProtectedEnrollToken),
        };
    }

    public void Save(AgentSettings settings)
    {
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(_path)!);
        ArgumentNullException.ThrowIfNull(settings);
        var toWrite = settings with
        {
            ProtectedAgentKey = settings.HasAgentKey ? _protector.Protect(settings.AgentKey) : null,
            ProtectedDeviceSecret = string.IsNullOrEmpty(settings.DeviceSecret) ? null : _protector.Protect(settings.DeviceSecret),
            ProtectedEnrollToken = string.IsNullOrEmpty(settings.EnrollToken) ? null : _protector.Protect(settings.EnrollToken),
        };
        var tmp = _path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(toWrite, Json));
        File.Move(tmp, _path, overwrite: true);
    }
}
