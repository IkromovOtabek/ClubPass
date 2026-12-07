using System.Text.Json;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Config;

/// <summary>
/// Oxirgi olingan xavfsizlik siyosati (ProgramData\ClubPass\security.json — faqat SYSTEM va adminlar).
/// Kompyuter yoqilganda server bilan aloqa bo'lmasa ham cheklovlar darhol ishlaydi.
/// Fayl yo'q yoki buzilgan bo'lsa — <see cref="PcSecurityPolicy.Default"/> (hech qachon "ochiq" emas).
/// </summary>
public sealed class SecurityStore(string path)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public string Path => path;

    public PcSecurityPolicy Load()
    {
        try
        {
            if (!File.Exists(path)) return PcSecurityPolicy.Default;
            var p = JsonSerializer.Deserialize<PcSecurityPolicy>(File.ReadAllText(path), Json);
            return p is null ? PcSecurityPolicy.Default : p with { AllowedApps = p.AllowedApps ?? [] };
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            return PcSecurityPolicy.Default;
        }
    }

    /// <summary>Atomik yozish (vaqtinchalik fayl → almashtirish)</summary>
    public void Save(PcSecurityPolicy policy)
    {
        ArgumentNullException.ThrowIfNull(policy);
        var dir = System.IO.Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(policy, Json));
        File.Move(tmp, path, overwrite: true);
    }
}
