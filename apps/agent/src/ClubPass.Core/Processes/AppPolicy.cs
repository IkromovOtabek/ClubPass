namespace ClubPass.Core.Processes;

/// <summary>
/// Dasturlar siyosati: nomni server bilan bir xil normallashtirish (`normalizeExeName` — ws-events.ts),
/// taqiqlanganini aniqlash va statistika uchun foydalanuvchi dasturlarini ajratish.
/// </summary>
public static class AppPolicy
{
    /// <summary>Yo'lsiz, `.exe`siz, kichik harf: `C:\Games\CS2.EXE` → `cs2`</summary>
    public static string Normalize(string name)
    {
        ArgumentNullException.ThrowIfNull(name);
        var trimmed = name.Trim();
        var slash = trimmed.LastIndexOfAny(['\\', '/']);
        var baseName = slash >= 0 ? trimmed[(slash + 1)..] : trimmed;
        if (baseName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) baseName = baseName[..^4];
        return baseName.ToLowerInvariant();
    }

    /// <summary>true — jarayon foydalanuvchi sessiyasida va taqiqlangan ro'yxatda</summary>
    public static bool IsBlocked(string processName, int processSessionId, int userSessionId, IReadOnlySet<string> blocked)
    {
        ArgumentNullException.ThrowIfNull(blocked);
        if (blocked.Count == 0 || userSessionId <= 0 || processSessionId != userSessionId) return false;
        return blocked.Contains(Normalize(processName));
    }

    /// <summary>
    /// Statistika uchun: foydalanuvchi sessiyasidagi, ruxsat etilgan (tizim/ClubPass) ro'yxatda
    /// bo'lmagan jarayonlar — takrorsiz, normallashgan, ko'pi bilan 50 ta.
    /// </summary>
    public static IReadOnlyList<string> UserApps(
        IEnumerable<(string Name, int SessionId)> processes,
        int userSessionId,
        IEnumerable<string>? allowList = null)
    {
        ArgumentNullException.ThrowIfNull(processes);
        if (userSessionId <= 0) return [];
        var allow = allowList?.ToList();
        return processes
            .Where(p => ProcessPolicy.ShouldKill(p.Name, p.SessionId, userSessionId, allow))
            .Select(p => Normalize(p.Name))
            .Where(n => n.Length is > 0 and <= 64)
            .Distinct()
            .OrderBy(n => n, StringComparer.Ordinal)
            .Take(50)
            .ToList();
    }
}
