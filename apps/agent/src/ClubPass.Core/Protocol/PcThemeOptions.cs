using System.Text.Json;
using System.Text.RegularExpressions;

namespace ClubPass.Core.Protocol;

/// <summary>
/// Klub egasining tema moslamalari (`pcThemeOptionsSchema` — packages/shared/src/pc-themes.ts).
/// Berilmagan (null) maydon temadagi qiymatni oladi. Ranglar `#RRGGBB`, TileSize S|M|L, Shape rounded|angular.
/// </summary>
public sealed partial record PcThemeOptions(
    string? Primary = null,
    string? Secondary = null,
    string? TileSize = null,
    string? Shape = null,
    bool? Glow = null,
    bool? Banner = null)
{
    /// <summary>Karta o'lchami → tema eniga ko'paytuvchi (`PC_TILE_SCALE`)</summary>
    public double TileScale => TileSize switch { "S" => 0.8, "L" => 1.25, _ => 1 };

    /// <summary>
    /// Serverdan kelgan xom qiymat. Obyekt bo'lmasa — null; noto'g'ri maydon e'tiborsiz (tema qiymati qoladi),
    /// shunda bitta xato maydon butun config'ni buzmaydi.
    /// </summary>
    public static PcThemeOptions? From(JsonElement? raw)
    {
        if (raw is not { ValueKind: JsonValueKind.Object } o) return null;
        return new PcThemeOptions(
            Hex(o, "primary"),
            Hex(o, "secondary"),
            OneOf(o, "tileSize", "S", "M", "L"),
            OneOf(o, "shape", "rounded", "angular"),
            Bool(o, "glow"),
            Bool(o, "banner"));
    }

    private static string? Str(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static string? Hex(JsonElement o, string name) =>
        Str(o, name) is { } s && HexRe().IsMatch(s) ? s.ToUpperInvariant() : null;

    private static string? OneOf(JsonElement o, string name, params string[] allowed) =>
        Str(o, name) is { } s && allowed.Contains(s, StringComparer.Ordinal) ? s : null;

    private static bool? Bool(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? v.GetBoolean()
            : null;

    [GeneratedRegex("^#[0-9A-Fa-f]{6}$")]
    private static partial Regex HexRe();
}
