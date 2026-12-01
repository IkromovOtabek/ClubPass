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
        if (string.IsNullOrEmpty(s.ProtectedAgentKey)) throw new InvalidDataException("agent.json'da kalit yo'q");
        return s with { AgentKey = _protector.Unprotect(s.ProtectedAgentKey) };
    }

    public void Save(AgentSettings settings)
    {
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(_path)!);
        var toWrite = settings with { ProtectedAgentKey = _protector.Protect(settings.AgentKey) };
        var tmp = _path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(toWrite, Json));
        File.Move(tmp, _path, overwrite: true);
    }
}
