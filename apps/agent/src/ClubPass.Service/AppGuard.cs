using ClubPass.Core.Processes;
using ClubPass.Core.Protocol;

namespace ClubPass.Service;

/// <summary>
/// Jarayonlar nazorati (har 2 soniyada): snapshot → <see cref="ProcessGuard"/> qarori → yopish.
/// Ishonchli papkalar: Windows, ClubPass, katalogdagi o'yinlar; ishonchsiz: Downloads, Desktop, Temp,
/// Public, Windows'ning foydalanuvchi yoza oladigan ichki papkalari va olinadigan disklar.
/// </summary>
internal sealed class AppGuard(ILogger<AppGuard> log, SystemPolicy policy)
{
    private readonly object _gate = new();
    private IReadOnlyList<string> _gameDirs = [];
    private IReadOnlySet<int> _trusted = new HashSet<int>();
    private bool _explorerIsShell;
    private readonly Dictionary<string, DateTime> _lastLogged = new(StringComparer.Ordinal);

    private static readonly string WindowsDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);

    /// <summary>Katalog keldi: o'yinlar papkalari (env o'zgaruvchilari ochiladi, keng papkalar olinmaydi)</summary>
    public void SetCatalog(CatalogPayload catalog)
    {
        ArgumentNullException.ThrowIfNull(catalog);
        var dirs = ProcessGuard.GameDirectories(
            catalog.Games.Select(g => Environment.ExpandEnvironmentVariables(g.ExePath ?? "")),
            BroadDirs());
        lock (_gate) _gameDirs = dirs;
        log.LogInformation("O'yin papkalari: {Count}", dirs.Count);
    }

    /// <returns>Yopilgan jarayonlar soni</returns>
    public int Enforce(int userSessionId, PcSecurityPolicy guardPolicy, IReadOnlySet<string> blocked)
    {
        if (userSessionId <= 0) return 0;
        var profile = policy.UserProfileDir;
        // Qobiq sessiya o'rtasida almashtirilgan: explorer'ni yopish uni qayta ochadi va o'yin fokusini tortadi
        var explorerIsShell = guardPolicy.RestrictShell && policy.ExplorerIsLogonShell(userSessionId);
        if (explorerIsShell != _explorerIsShell)
        {
            _explorerIsShell = explorerIsShell;
            if (explorerIsShell)
                log.LogInformation("Explorer shu kirishning qobig'i — keyingi kirishgacha yopilmaydi (sessiya {Session})", userSessionId);
        }
        GuardContext ctx;
        IReadOnlySet<int> trusted;
        lock (_gate)
        {
            ctx = new GuardContext
            {
                UserSessionId = userSessionId,
                Policy = guardPolicy,
                Blocked = blocked,
                InstallDir = AppContext.BaseDirectory,
                WindowsDir = WindowsDir,
                UserProfileDir = profile,
                GameDirs = _gameDirs,
                UntrustedDirs = UntrustedDirs(profile),
                ExplorerIsLogonShell = explorerIsShell,
            };
            trusted = _trusted;
        }
        // Siyosat o'chiq va taqiqlangan ro'yxat bo'sh — snapshot shart emas
        if (!guardPolicy.BlockSystemTools && !guardPolicy.RestrictShell && !guardPolicy.AppAllowlist && blocked.Count == 0)
            return 0;

        var snapshot = ProcessSnapshot.Take(userSessionId);
        var results = ProcessGuard.Evaluate(snapshot, ctx, trusted, out var next);
        lock (_gate) _trusted = next;

        var killed = 0;
        foreach (var (p, verdict) in results)
        {
            if (verdict == GuardVerdict.Allow) continue;
            if (!ProcessSnapshot.Kill(p.Pid)) continue;
            killed++;
            LogKill(p, verdict);
        }
        return killed;
    }

    /// <summary>Bir dastur uchun log daqiqasiga bir marta (qayta-qayta ochilsa Event Log to'lmasin)</summary>
    private void LogKill(ProcessFacts p, GuardVerdict verdict)
    {
        var key = verdict + ":" + AppPolicy.Normalize(p.Name);
        var now = DateTime.UtcNow;
        lock (_gate)
        {
            if (_lastLogged.TryGetValue(key, out var at) && now - at < TimeSpan.FromMinutes(1)) return;
            _lastLogged[key] = now;
            if (_lastLogged.Count > 500) _lastLogged.Clear();
        }
        log.LogWarning("Yopildi ({Verdict}): {Name} — {Path}", verdict, p.Name, p.Path ?? "?");
    }

    private static List<string> BroadDirs()
    {
        var list = new List<string>
        {
            WindowsDir,
            Environment.GetFolderPath(Environment.SpecialFolder.System),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            Path.Combine(Path.GetPathRoot(WindowsDir) ?? @"C:\", "Users"),
        };
        return list;
    }

    private static List<string> UntrustedDirs(string? profile)
    {
        var list = new List<string>
        {
            Path.Combine(WindowsDir, "Temp"),
            Path.Combine(WindowsDir, "Tasks"),
            Path.Combine(WindowsDir, "tracing"),
            Path.Combine(WindowsDir, @"System32\Tasks"),
            Path.Combine(WindowsDir, @"System32\spool\drivers\color"),
            Path.Combine(WindowsDir, @"SysWOW64\Tasks"),
            Path.Combine(Path.GetPathRoot(WindowsDir) ?? @"C:\", @"Users\Public"),
        };
        if (profile is not null)
        {
            list.Add(Path.Combine(profile, "Downloads"));
            list.Add(Path.Combine(profile, "Desktop"));
            list.Add(Path.Combine(profile, "Documents"));
            list.Add(Path.Combine(profile, @"AppData\Local\Temp"));
            list.Add(Path.Combine(profile, @"AppData\Local\Microsoft\Windows\INetCache"));
        }
        try
        {
            foreach (var d in DriveInfo.GetDrives())
            {
                // Tarmoq disklari ishonchsiz emas: ba'zi klublar o'yinlarni tarmoq/diskless serverdan ishga tushiradi
                if (d.DriveType is DriveType.Removable or DriveType.CDRom) list.Add(d.Name);
            }
        }
        catch (IOException)
        {
            // disk ro'yxati o'qilmadi — keyingi tekshiruvda
        }
        return list;
    }
}
