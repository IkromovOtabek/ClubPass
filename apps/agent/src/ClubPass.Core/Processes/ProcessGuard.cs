using ClubPass.Core.Protocol;

namespace ClubPass.Core.Processes;

/// <summary>Jarayon haqida xizmat bilgan ma'lumot (yo'l o'qilmasa null)</summary>
public sealed record ProcessFacts(int Pid, int ParentPid, string Name, string? Path, int SessionId);

public enum GuardVerdict
{
    Allow,

    /// <summary>Klub taqiqlagan dastur (admin ro'yxati)</summary>
    KillBlocked,

    /// <summary>cmd, PowerShell, regedit, Task Manager va boshqa tizim vositalari</summary>
    KillSystemTool,

    /// <summary>Explorer, Sozlamalar — ClubPass qobig'idan chiqish yo'llari</summary>
    KillShellEscape,

    /// <summary>Yuklab olinganlar, ish stoli, vaqtinchalik papkalar, fleshka</summary>
    KillUntrustedLocation,

    /// <summary>Ruxsat etilganlar ro'yxatida yo'q (allowlist rejimi)</summary>
    KillNotAllowed,
}

/// <summary>
/// Xizmat har necha soniyada beradigan muhit: kim foydalanuvchi, qaysi papkalar ishonchli/ishonchsiz.
/// Barcha yo'llar Windows ko'rinishida (`C:\...`); solishtirish katta-kichik harfsiz.
/// </summary>
public sealed record GuardContext
{
    public required int UserSessionId { get; init; }

    /// <summary>Shu foydalanuvchiga amal qiladigan siyosat (admin akkaunti cheklanmasa — <see cref="PcSecurityPolicy.Off"/>)</summary>
    public required PcSecurityPolicy Policy { get; init; }

    public IReadOnlySet<string> Blocked { get; init; } = new HashSet<string>();

    /// <summary>ClubPass o'rnatilgan papka — `clubpass*` nomli jarayonlar faqat shu yerdan ishonchli</summary>
    public string? InstallDir { get; init; }

    /// <summary>%WINDIR% — tizim dasturlari (allowlist rejimida ruxsat, ishonchsiz ichki papkalaridan tashqari)</summary>
    public string? WindowsDir { get; init; }

    /// <summary>Foydalanuvchi profili (C:\Users\mijoz) — o'rnatilgan nom ro'yxati bu yerda ishlamaydi</summary>
    public string? UserProfileDir { get; init; }

    /// <summary>Katalogdagi o'yinlar papkalari (<see cref="ProcessGuard.GameDirectories"/>)</summary>
    public IReadOnlyList<string> GameDirs { get; init; } = [];

    /// <summary>Hech qachon ishonilmaydigan joylar: Downloads, Desktop, Temp, olinadigan disklar, Windows\Temp…</summary>
    public IReadOnlyList<string> UntrustedDirs { get; init; } = [];

    /// <summary>
    /// Explorer shu kirishning Windows qobig'i (ClubPass qobig'i foydalanuvchi kirgandan keyin yoqilgan):
    /// uni yopish befoyda — Windows darhol qayta ochadi va har safar o'yindan fokusni tortib oladi.
    /// Keyingi kirishdan ClubPass qobig'i ishlaydi va explorer yana yopiladi.
    /// </summary>
    public bool ExplorerIsLogonShell { get; init; }

    /// <summary>Sessiya tugaganda ham yopilmaydigan tizim/drayver jarayonlari (nom bo'yicha)</summary>
    public IReadOnlyList<string> SystemNames { get; init; } = ProcessPolicy.DefaultAllowList;
}

/// <summary>
/// Mijoz sessiyasidagi jarayonlarni baholash (platformadan mustaqil, to'liq test qilinadi).
/// Tartib: ClubPass → taqiqlangan → tizim vositalari → qobiqdan chiqish → (allowlist rejimida)
/// ishonchsiz joy → Windows → o'yin papkasi va o'yin ishga tushirgan jarayonlar → ruxsat etilgan nomlar.
/// O'yin papkasidagi jarayon "langar": uning bolalari (launcher → o'yin) ham ruxsat oladi va
/// launcher yopilsa ham eslab qolinadi (<see cref="Evaluate"/> trusted to'plami).
/// </summary>
public static class ProcessGuard
{
    /// <summary>Mijoz uchun xavfli tizim vositalari (normallashgan nom)</summary>
    public static readonly IReadOnlySet<string> SystemTools = new HashSet<string>(StringComparer.Ordinal)
    {
        "cmd", "powershell", "powershell_ise", "pwsh", "wt", "windowsterminal", "openconsole",
        "regedit", "regedt32", "reg", "mmc", "taskmgr", "resmon", "perfmon", "msconfig", "msinfo32",
        "compmgmtlauncher", "eventvwr", "gpedit", "secpol", "services", "devmgmt", "diskmgmt", "lusrmgr",
        "wscript", "cscript", "mshta", "wmic", "certutil", "bitsadmin", "msiexec", "control",
        "regsvr32", "installutil", "msbuild", "cmstp", "odbcad32", "systempropertiesadvanced",
        "systempropertiesprotection", "systempropertiesremote", "netplwiz", "useraccountcontrolsettings",
        "procexp", "procexp64", "processhacker", "systeminformer", "autoruns", "psexec", "anydesk", "teamviewer",
        "rustdesk", "ammyy_admin", "taskschd", "schtasks", "at", "sc", "net", "net1", "takeown", "icacls",
        "bcdedit", "diskpart", "vssadmin", "wbadmin", "fsutil",
    };

    /// <summary>ClubPass qobig'idan Windows'ga chiqish yo'llari</summary>
    public static readonly IReadOnlySet<string> ShellEscapes = new HashSet<string>(StringComparer.Ordinal)
    {
        "explorer", "systemsettings", "systemsettingsadminflows", "startmenuexperiencehost", "searchhost",
        "searchapp", "quickassist", "msra", "mstsc",
    };

    /// <summary>Allowlist rejimida ham ruxsat: launcherlar ichki brauzeri va h.k. (profildan tashqarida)</summary>
    public static readonly IReadOnlySet<string> RuntimeHelpers = new HashSet<string>(StringComparer.Ordinal)
    {
        "msedgewebview2", "crashpad_handler", "werfault", "wermgr",
        // Videokarta sozlamalari (mijoz panelidagi NVIDIA/AMD tugmasi)
        "nvcplui", "nvidia app", "nvidia overlay", "nvidia share", "nvcontainer", "nvdisplay.container",
        "radeonsoftware", "amdrsserv", "radeonsettings", "cncmd",
    };

    /// <summary>
    /// Explorer joriy kirishning qobig'imi: foydalanuvchi qobig'i ClubPass emas yoki u sessiya
    /// boshlangandan keyin almashtirilgan (Windows qobiqni faqat kirishda o'qiydi). Vaqt noma'lum — yo'q.
    /// </summary>
    public static bool IsExplorerLogonShell(bool clubPassShellSet, DateTime? shellChangedUtc, DateTime? sessionStartUtc) =>
        !clubPassShellSet || (shellChangedUtc is { } changed && sessionStartUtc is { } start && changed > start);

    /// <summary>Bitta jarayonni baholash (ota-ona ishonchi hisobga olinmaydi)</summary>
    public static GuardVerdict Decide(ProcessFacts p, GuardContext ctx) =>
        Evaluate([p], ctx, new HashSet<int>(), out _)[0].Verdict;

    /// <summary>
    /// Bir snapshot'ni baholaydi. <paramref name="trusted"/> — oldingi tekshiruvda o'yin orqali ruxsat
    /// olgan PID'lar; <paramref name="nextTrusted"/> — keyingi tekshiruv uchun (faqat tirik jarayonlar).
    /// </summary>
    public static IReadOnlyList<(ProcessFacts Process, GuardVerdict Verdict)> Evaluate(
        IReadOnlyList<ProcessFacts> processes,
        GuardContext ctx,
        IReadOnlySet<int> trusted,
        out IReadOnlySet<int> nextTrusted)
    {
        ArgumentNullException.ThrowIfNull(processes);
        ArgumentNullException.ThrowIfNull(ctx);
        ArgumentNullException.ThrowIfNull(trusted);

        var byPid = new Dictionary<int, ProcessFacts>();
        foreach (var p in processes) byPid[p.Pid] = p;

        var anchors = new HashSet<int>(); // o'yin papkasidagi yoki o'yin ishga tushirgan
        var results = new List<(ProcessFacts, GuardVerdict)>(processes.Count);
        var memo = new Dictionary<int, GuardVerdict>();

        foreach (var p in processes) results.Add((p, Judge(p)));
        nextTrusted = anchors;
        return results;

        GuardVerdict Judge(ProcessFacts p)
        {
            if (memo.TryGetValue(p.Pid, out var known)) return known;
            memo[p.Pid] = GuardVerdict.Allow; // aylanishdan himoya (PID qayta ishlatilgan bo'lsa)
            var verdict = JudgeCore(p);
            memo[p.Pid] = verdict;
            return verdict;
        }

        GuardVerdict JudgeCore(ProcessFacts p)
        {
            if (ctx.UserSessionId <= 0 || p.SessionId != ctx.UserSessionId) return GuardVerdict.Allow;
            var name = AppPolicy.Normalize(p.Name);
            var path = NormalizePath(p.Path);
            var policy = ctx.Policy;

            if (IsClubPass(name, path, ctx)) return GuardVerdict.Allow;
            if (ctx.Blocked.Contains(name)) return GuardVerdict.KillBlocked;
            if (policy.BlockSystemTools && SystemTools.Contains(name))
            {
                // ClubPass qobig'i o'yinni .bat/.cmd orqali ishga tushirsa — cmd.exe uning bolasi
                // (o'yinning o'zi emas); qolgan tizim vositalari avvalgidek yopiladi.
                if (name == "cmd" && IsShellChild(p, ctx, path, byPid, Judge))
                {
                    anchors.Add(p.Pid);
                    return GuardVerdict.Allow;
                }
                return GuardVerdict.KillSystemTool;
            }
            if (policy.RestrictShell && ShellEscapes.Contains(name) && !(name == "explorer" && ctx.ExplorerIsLogonShell))
                return GuardVerdict.KillShellEscape;
            if (!policy.AppAllowlist) return GuardVerdict.Allow;

            // Yo'l o'qilmadi (himoyalangan tizim jarayoni) — qaror qilib bo'lmaydi
            if (path is null) return GuardVerdict.Allow;
            if (ctx.UntrustedDirs.Any(d => IsUnder(path, d))) return GuardVerdict.KillUntrustedLocation;

            if (ctx.GameDirs.Any(d => IsUnder(path, d)) || trusted.Contains(p.Pid))
            {
                anchors.Add(p.Pid);
                return GuardVerdict.Allow;
            }
            // O'yin (yoki launcher) ishga tushirgan jarayon
            if (p.ParentPid != p.Pid && byPid.TryGetValue(p.ParentPid, out var parent)
                && Judge(parent) == GuardVerdict.Allow && anchors.Contains(parent.Pid))
            {
                anchors.Add(p.Pid);
                return GuardVerdict.Allow;
            }

            if (ctx.WindowsDir is { } win && IsUnder(path, win)) return GuardVerdict.Allow;
            if (policy.AllowedApps.Any(a => string.Equals(AppPolicy.Normalize(a), name, StringComparison.Ordinal)))
                return GuardVerdict.Allow;

            // O'rnatilgan tizim/drayver nomlari — faqat foydalanuvchi o'zi yoza oladigan profildan tashqarida
            var inProfile = ctx.UserProfileDir is { } profile && IsUnder(path, profile);
            if (!inProfile
                && (RuntimeHelpers.Contains(name)
                    || ctx.SystemNames.Any(s => string.Equals(AppPolicy.Normalize(s), name, StringComparison.Ordinal))))
                return GuardVerdict.Allow;

            return GuardVerdict.KillNotAllowed;
        }
    }

    /// <summary>Jarayon haqiqiy ClubPass qobig'i (Shell) ochgan cmd.mi — tizim yo'lida va ota-ona ruxsatli</summary>
    private static bool IsShellChild(
        ProcessFacts p,
        GuardContext ctx,
        string? path,
        Dictionary<int, ProcessFacts> byPid,
        Func<ProcessFacts, GuardVerdict> judge)
    {
        if (path is not null && ctx.WindowsDir is { } win && !IsUnder(path, win)) return false;
        if (p.ParentPid == p.Pid || !byPid.TryGetValue(p.ParentPid, out var parent)) return false;
        return AppPolicy.Normalize(parent.Name) == "clubpass.shell" && judge(parent) == GuardVerdict.Allow;
    }

    /// <summary>
    /// Katalogdagi o'yinlar yo'llaridan papkalar: faqat to'liq yo'l (`C:\…`, `\\server\…`), disk ildizi va
    /// juda keng papkalar (Windows, Program Files, Users…) olinmaydi — butun diskka ruxsat berilmasin.
    /// </summary>
    public static IReadOnlyList<string> GameDirectories(IEnumerable<string?> exePaths, IEnumerable<string?> broadDirs)
    {
        ArgumentNullException.ThrowIfNull(exePaths);
        ArgumentNullException.ThrowIfNull(broadDirs);
        var broad = broadDirs.Select(NormalizePath).OfType<string>().ToHashSet(StringComparer.Ordinal);
        var dirs = new HashSet<string>(StringComparer.Ordinal);
        foreach (var raw in exePaths)
        {
            var exe = NormalizePath(raw?.Trim().Trim('"'));
            if (exe is null || !IsAbsolute(exe)) continue;
            var slash = exe.LastIndexOf('\\');
            if (slash <= 0) continue;
            var dir = exe[..slash];
            if (IsDriveRoot(dir) || (dir.StartsWith(@"\\", StringComparison.Ordinal) && dir.Count(c => c == '\\') < 4)) continue;
            if (broad.Contains(dir)) continue;
            dirs.Add(dir);
        }
        return dirs.Order(StringComparer.Ordinal).ToList();
    }

    /// <summary>`c:/Games/X/` → `c:\games\x` (kichik harf, oxirida `\`siz); bo'sh bo'lsa null</summary>
    public static string? NormalizePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        var p = path.Trim().Replace('/', '\\');
        if (p.StartsWith(@"\\?\", StringComparison.Ordinal)) p = p[4..];
        while (p.Length > 3 && p.EndsWith('\\')) p = p[..^1];
        if (p.Length == 3 && p[1] == ':' && p[2] == '\\') p = p[..2];
        return p.ToLowerInvariant();
    }

    /// <summary>Yo'l shu papka ichidami (ikkalasi ham <see cref="NormalizePath"/>dan o'tgan bo'lishi shart emas)</summary>
    public static bool IsUnder(string path, string dir)
    {
        var p = NormalizePath(path);
        var d = NormalizePath(dir);
        if (p is null || d is null) return false;
        return p.Length > d.Length && p.StartsWith(d, StringComparison.Ordinal) && p[d.Length] == '\\';
    }

    private static bool IsClubPass(string name, string? path, GuardContext ctx)
    {
        if (!name.StartsWith("clubpass", StringComparison.Ordinal)) return false;
        // Nomni o'zgartirib qo'yilgan begona fayl ishonch olmasin
        return path is null || ctx.InstallDir is null || IsUnder(path, ctx.InstallDir);
    }

    private static bool IsAbsolute(string p) =>
        (p.Length >= 3 && char.IsAsciiLetter(p[0]) && p[1] == ':' && p[2] == '\\') || p.StartsWith(@"\\", StringComparison.Ordinal);

    private static bool IsDriveRoot(string dir) => dir.Length == 2 && dir[1] == ':';
}
