using System.Text.Json;
using System.Text.RegularExpressions;
using ClubPass.Core.Protocol;
using Microsoft.Win32;

namespace ClubPass.Service;

/// <summary>
/// Kompyuterga o'rnatilgan o'yinlarni topadi: Steam (libraryfolders.vdf + appmanifest),
/// Epic Games (manifests), Riot (standart yo'llar). Har manba alohida try/catch bilan —
/// biri yiqilsa qolganlari ishlayveradi. Faqat Windows'da haqiqiy natija beradi.
/// Natija adminga `agent.gamesScanResult` bilan boradi, ishga tushirish yo'li tuzatilishi mumkin.
/// </summary>
internal static class GameScanner
{
    /// <summary>O'yin ishga tushirish fayli bo'lmagan yordamchi fayllar (nom ichida uchrasa — tashlanadi)</summary>
    private static readonly string[] ExeNoise =
    {
        "unins", "uninstall", "setup", "vcredist", "vc_redist", "dxsetup", "dxwebsetup",
        "directx", "dotnet", "crashhandler", "crashreport", "crashpad", "redist",
        "cefprocess", "subprocess", "notification_helper", "touchup", "handler",
        "updater", "update", "report", "diagnostic", "benchmark", "steambackup",
        "worldedit", "crack", "keygen", "activation", "activator", "patch", "cleanup",
        "config", "settings", "editor", "server", "dedicated", "install",
    };

    /// <summary>Faqat .bat/.cmd uchun qo'shimcha yordamchi skriptlar</summary>
    private static readonly string[] BatchNoise =
    {
        "fix", "repair", "clean", "delete", "remove", "regist", "language", "reset", "backup", "restore",
    };

    private static bool IsNoise(string exePath)
    {
        var name = Path.GetFileNameWithoutExtension(exePath).ToLowerInvariant();
        if (Array.Exists(ExeNoise, n => name.Contains(n, StringComparison.Ordinal))) return true;
        return IsBatch(exePath) && Array.Exists(BatchNoise, n => name.Contains(n, StringComparison.Ordinal));
    }

    private static bool IsBatch(string path) =>
        path.EndsWith(".bat", StringComparison.OrdinalIgnoreCase)
        || path.EndsWith(".cmd", StringComparison.OrdinalIgnoreCase);

    private static bool IsLaunchFile(string path) =>
        path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || IsBatch(path);

    /// <summary>Windows/tizim papkasidagi exe — o'yin emas (yorliq skanerida tashlanadi)</summary>
    private static bool IsSystemPath(string exePath)
    {
        var win = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        return !string.IsNullOrEmpty(win) && exePath.StartsWith(win, StringComparison.OrdinalIgnoreCase);
    }

    public static IReadOnlyList<ScannedGame> Scan(ILogger log)
    {
        var found = new List<ScannedGame>();
        TryAdd(log, "Internet", () => ScanInternetApps(), found);
        TryAdd(log, "Steam", () => ScanSteam(log), found);
        TryAdd(log, "Epic", () => ScanEpic(log), found);
        TryAdd(log, "Riot", () => ScanRiot(), found);
        TryAdd(log, "Papka", () => ScanFolders(log), found);
        TryAdd(log, "Yorliq", () => ScanShortcuts(log), found);

        // Dedup — exe yo'li bo'yicha (katta/kichik harf farqsiz)
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unique = new List<ScannedGame>();
        foreach (var g in found)
        {
            if (string.IsNullOrWhiteSpace(g.Name) || string.IsNullOrWhiteSpace(g.ExePath)) continue;
            if (g.ExePath.Length > 500) continue;
            if (!seen.Add(g.ExePath)) continue;
            var name = g.Name.Length > 120 ? g.Name[..120] : g.Name;
            unique.Add(g with { Name = name });
        }
        return unique.OrderBy(g => g.Name, StringComparer.OrdinalIgnoreCase).Take(500).ToList();
    }

    private static void TryAdd(ILogger log, string source, Func<IEnumerable<ScannedGame>> scan, List<ScannedGame> into)
    {
        try { into.AddRange(scan()); }
        catch (Exception e) { log.LogWarning("{Source} o'yin skaneri: {Message}", source, e.Message); }
    }

    // ---------------- Internet dasturlari ----------------

    /// <summary>
    /// Brauzerlar, launcherlar va messenjerlar ma'lum o'rnatish joylaridan (source "Internet").
    /// Admin import qilganda guruhni `suggestGameGroup` (shared) "Internet" qiladi.
    /// </summary>
    private static IEnumerable<ScannedGame> ScanInternetApps()
    {
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        var pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        // Xizmat SYSTEM nomidan ishlaydi — uning AppData'si emas, mijoz profillari kerak
        var locals = UserDataDirs(@"AppData\Local", Environment.SpecialFolder.LocalApplicationData);
        var roamings = UserDataDirs(@"AppData\Roaming", Environment.SpecialFolder.ApplicationData);
        string[] InLocal(string rel) => locals.Select(d => Path.Combine(d, rel)).ToArray();
        string[] InRoaming(string rel) => roamings.Select(d => Path.Combine(d, rel)).ToArray();

        var candidates = new (string Name, string[] Paths)[]
        {
            ("Google Chrome", [Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                               Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                               .. InLocal(@"Google\Chrome\Application\chrome.exe")]),
            ("Microsoft Edge", [Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe")]),
            ("Mozilla Firefox", [Path.Combine(pf, @"Mozilla Firefox\firefox.exe"),
                                 Path.Combine(pf86, @"Mozilla Firefox\firefox.exe")]),
            ("Opera", InLocal(@"Programs\Opera\opera.exe")),
            ("Opera GX", InLocal(@"Programs\Opera GX\opera.exe")),
            ("Yandex Browser", InLocal(@"Yandex\YandexBrowser\Application\browser.exe")),
            ("Brave", [Path.Combine(pf, @"BraveSoftware\Brave-Browser\Application\brave.exe")]),
            ("Steam", SteamPath() is { } steam ? [Path.Combine(steam, "steam.exe")] : []),
            ("Epic Games Launcher", [Path.Combine(pf86, @"Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe"),
                                     Path.Combine(pf86, @"Epic Games\Launcher\Portal\Binaries\Win32\EpicGamesLauncher.exe")]),
            ("Battle.net", [Path.Combine(pf86, @"Battle.net\Battle.net Launcher.exe")]),
            ("Riot Client", [@"C:\Riot Games\Riot Client\RiotClientServices.exe"]),
            ("EA app", [Path.Combine(pf, @"Electronic Arts\EA Desktop\EA Desktop\EADesktop.exe")]),
            ("Ubisoft Connect", [Path.Combine(pf86, @"Ubisoft\Ubisoft Game Launcher\UbisoftConnect.exe")]),
            ("Discord", locals.SelectMany(DiscordExe).ToArray()),
            ("Telegram", InRoaming(@"Telegram Desktop\Telegram.exe")),
        };

        foreach (var (name, paths) in candidates)
        {
            var hit = paths.FirstOrDefault(File.Exists);
            if (hit is not null) yield return new ScannedGame(name, hit, "Internet");
        }
    }

    /// <summary>
    /// Barcha mijoz profillaridagi `{profil}\{rel}` papkalari (Public/Default tashlanadi) + joriy jarayonniki.
    /// Profillar ildizi — ProfileList\ProfilesDirectory (odatda C:\Users).
    /// </summary>
    private static List<string> UserDataDirs(string rel, Environment.SpecialFolder own)
    {
        var dirs = new List<string>();
        var mine = Environment.GetFolderPath(own);
        if (!string.IsNullOrEmpty(mine)) dirs.Add(mine);

        var root = RegString(Registry.LocalMachine, @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList", "ProfilesDirectory");
        root = root is null
            ? Path.Combine(Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.Windows)) ?? @"C:\", "Users")
            : Environment.ExpandEnvironmentVariables(root);
        if (!Directory.Exists(root)) return dirs;
        try
        {
            foreach (var profile in Directory.GetDirectories(root))
            {
                var name = Path.GetFileName(profile);
                if (name is "Public" or "Default" or "Default User" or "All Users") continue;
                var dir = Path.Combine(profile, rel);
                if (Directory.Exists(dir) && !dirs.Contains(dir, StringComparer.OrdinalIgnoreCase)) dirs.Add(dir);
            }
        }
        catch { /* profil papkasini o'qib bo'lmadi — faqat joriy jarayonniki */ }
        return dirs;
    }

    /// <summary>Discord: %LOCALAPPDATA%\Discord\app-x.y.z\Discord.exe (eng yangi versiya)</summary>
    private static string[] DiscordExe(string local)
    {
        var root = Path.Combine(local, "Discord");
        if (!Directory.Exists(root)) return [];
        try
        {
            return Directory.GetDirectories(root, "app-*")
                .OrderByDescending(d => d, StringComparer.OrdinalIgnoreCase)
                .Select(d => Path.Combine(d, "Discord.exe"))
                .ToArray();
        }
        catch { return []; }
    }

    // ---------------- Steam ----------------

    private static IEnumerable<ScannedGame> ScanSteam(ILogger log)
    {
        var steam = SteamPath();
        if (steam is null) yield break;
        foreach (var lib in SteamLibraries(steam))
        {
            var apps = Path.Combine(lib, "steamapps");
            if (!Directory.Exists(apps)) continue;
            string[] manifests;
            try { manifests = Directory.GetFiles(apps, "appmanifest_*.acf"); }
            catch { continue; }
            foreach (var acf in manifests)
            {
                ScannedGame? game = null;
                try
                {
                    var text = File.ReadAllText(acf);
                    var name = VdfValue(text, "name");
                    var installdir = VdfValue(text, "installdir");
                    if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(installdir)) continue;
                    var dir = Path.Combine(apps, "common", installdir);
                    if (!Directory.Exists(dir)) continue;
                    var exe = BestExe(dir);
                    if (exe is not null) game = new ScannedGame(name, exe, "Steam");
                }
                catch (Exception e) { log.LogDebug("Steam acf {File}: {Message}", acf, e.Message); }
                if (game is not null) yield return game;
            }
        }
    }

    private static string? SteamPath()
    {
        var p = RegString(Registry.CurrentUser, @"Software\Valve\Steam", "SteamPath")
             ?? RegString(Registry.LocalMachine, @"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath")
             ?? RegString(Registry.LocalMachine, @"SOFTWARE\Valve\Steam", "InstallPath");
        if (!string.IsNullOrWhiteSpace(p) && Directory.Exists(p)) return p;
        var def = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Steam");
        return Directory.Exists(def) ? def : null;
    }

    private static IEnumerable<string> SteamLibraries(string steam)
    {
        var libs = new List<string> { steam };
        var vdf = Path.Combine(steam, "steamapps", "libraryfolders.vdf");
        if (File.Exists(vdf))
        {
            var text = File.ReadAllText(vdf);
            foreach (Match m in Regex.Matches(text, "\"path\"\\s*\"([^\"]+)\""))
            {
                var path = m.Groups[1].Value.Replace(@"\\", @"\");
                if (Directory.Exists(path)) libs.Add(path);
            }
        }
        return libs.Distinct(StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>Katalogdagi eng katta (yordamchi bo'lmagan) ishga tushirish fayli — odatda o'yin exe'si</summary>
    private static string? BestExe(string dir) => BestExeForGame(dir, null, maxDepth: 3);

    /// <summary>
    /// O'yin ishga tushirish faylini (.exe/.bat/.cmd) tanlaydi: avval nomi papka nomiga mos kelgani
    /// (eng ishonchli), bo'lmasa o'yin papkasidagi ildiz .bat/.cmd (eski repack'lar launcheri),
    /// so'ng yordamchi bo'lmaganlaridan eng kattasi; hech biri yordamchi bo'lmasa — umuman eng kattasi.
    /// </summary>
    private static string? BestExeForGame(
        string dir,
        string? gameName,
        int maxDepth = 2,
        bool requireNameMatch = false,
        bool preferRootBatch = false)
    {
        var all = new List<(string Path, long Size)>();
        foreach (var file in EnumerateLaunchFiles(dir, maxDepth))
        {
            long size;
            try { size = new FileInfo(file).Length; }
            catch { continue; }
            all.Add((file, size));
        }
        if (all.Count == 0) return null;

        var clean = all.Where(e => !IsNoise(e.Path)).ToList();
        var pool = clean.Count > 0 ? clean : all;

        if (!string.IsNullOrWhiteSpace(gameName))
        {
            var want = NormalizeName(gameName);
            var match = pool
                .Where(e =>
                {
                    var n = NormalizeName(Path.GetFileNameWithoutExtension(e.Path));
                    return n.Length >= 3 && (n == want || want.Contains(n, StringComparison.Ordinal) || n.Contains(want, StringComparison.Ordinal));
                })
                .OrderByDescending(e => e.Size)
                .FirstOrDefault();
            if (match.Path is not null) return match.Path;
        }
        if (requireNameMatch) return null;

        if (preferRootBatch)
        {
            var rootDir = NormalizeDir(dir);
            var batch = pool
                .Where(e => IsBatch(e.Path)
                    && string.Equals(NormalizeDir(Path.GetDirectoryName(e.Path)), rootDir, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(e => e.Size)
                .FirstOrDefault();
            if (batch.Path is not null) return batch.Path;
        }

        return pool.OrderByDescending(e => e.Size).First().Path;
    }

    private static string NormalizeDir(string? dir) =>
        (dir ?? "").TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);

    /// <summary>Taqqoslash uchun — faqat harf/raqam, kichik harf</summary>
    private static string NormalizeName(string s)
    {
        var chars = s.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant).ToArray();
        return new string(chars);
    }

    private static IEnumerable<string> EnumerateLaunchFiles(string root, int maxDepth)
    {
        var stack = new Stack<(string Dir, int Depth)>();
        stack.Push((root, 0));
        while (stack.Count > 0)
        {
            var (dir, depth) = stack.Pop();
            string[] files;
            try
            {
                var parts = new List<string>();
                parts.AddRange(Directory.GetFiles(dir, "*.exe"));
                parts.AddRange(Directory.GetFiles(dir, "*.bat"));
                parts.AddRange(Directory.GetFiles(dir, "*.cmd"));
                files = parts.ToArray();
            }
            catch { continue; }
            foreach (var f in files) yield return f;
            if (depth >= maxDepth) continue;
            string[] subs;
            try { subs = Directory.GetDirectories(dir); }
            catch { continue; }
            foreach (var s in subs) stack.Push((s, depth + 1));
        }
    }

    // ---------------- Epic Games ----------------

    private static IEnumerable<ScannedGame> ScanEpic(ILogger log)
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "Epic", "EpicGamesLauncher", "Data", "Manifests");
        if (!Directory.Exists(dir)) yield break;
        string[] items;
        try { items = Directory.GetFiles(dir, "*.item"); }
        catch { yield break; }
        foreach (var item in items)
        {
            ScannedGame? game = null;
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(item));
                var root = doc.RootElement;
                var name = JsonStr(root, "DisplayName");
                var loc = JsonStr(root, "InstallLocation");
                var exe = JsonStr(root, "LaunchExecutable");
                if (!string.IsNullOrWhiteSpace(name) && !string.IsNullOrWhiteSpace(loc)
                    && !string.IsNullOrWhiteSpace(exe) && exe!.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    game = new ScannedGame(name!, Path.Combine(loc!, exe), "Epic");
                }
            }
            catch (Exception e) { log.LogDebug("Epic {File}: {Message}", item, e.Message); }
            if (game is not null) yield return game;
        }
    }

    // ---------------- Riot ----------------

    private static IEnumerable<ScannedGame> ScanRiot()
    {
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        var candidates = new (string Name, string[] Paths)[]
        {
            ("VALORANT", new[]
            {
                @"C:\Riot Games\VALORANT\live\VALORANT.exe",
                Path.Combine(pf, "Riot Games", "VALORANT", "live", "VALORANT.exe"),
            }),
            ("League of Legends", new[]
            {
                @"C:\Riot Games\League of Legends\LeagueClient.exe",
                Path.Combine(pf, "Riot Games", "League of Legends", "LeagueClient.exe"),
            }),
        };
        foreach (var (name, paths) in candidates)
        {
            var hit = Array.Find(paths, File.Exists);
            if (hit is not null) yield return new ScannedGame(name, hit, "Riot");
        }
    }

    // ---------------- Disklardagi o'yin papkalari ----------------

    /// <summary>Windows yo'llari katta/kichik harfga befarq: "game" — Game/GAME ni ham qamraydi</summary>
    private static readonly string[] GameFolderNames =
    {
        "game", "games", "igri", "igry", "игры", "oyinlar", "o'yinlar", "gaming", "my games",
        "steamlibrary", "epic games", "riot games", "ubisoft", "ea games", "gog games", "repack", "repacks",
    };

    /// <summary>Disk ildizidagi o'yin bo'lmagan papkalar (tizim, drayver, foydalanuvchi)</summary>
    private static readonly HashSet<string> RootSkip = new(StringComparer.OrdinalIgnoreCase)
    {
        "$recycle.bin", "$windows.~bt", "$windows.~ws", "$sysreset", "system volume information", "windows",
        "windows.old", "program files", "program files (x86)", "programdata", "users", "documents and settings",
        "recovery", "perflogs", "boot", "efi", "msocache", "intel", "amd", "nvidia", "drivers", "config.msi",
        "onedrivetemp", "temp", "tmp", "xboxgames", "inetpub", "clubpass", "backup", "backups", "downloads",
        "documents", "music", "pictures", "videos", "photos", "films", "kino", "install", "soft", "distr",
    };

    /// <summary>
    /// Barcha qattiq disklar (C:, D:, E: ...): 1) keng tarqalgan o'yin papkalari (D:\game, D:\games,
    /// C:\Games ...) — har ichki papka bitta o'yin; 2) tizim diskidan boshqa disklarning ildizidagi
    /// papkalar (D:\Ballance) — ichida mos exe bo'lsa o'yin; 2a) ulardagi ichki o'yin papkasi
    /// (D:\diskda\game\CS 1.6) — ichki papkalari ham o'yin. Fayl nomi papka nomiga qarab tanlanadi.
    /// </summary>
    private static IEnumerable<ScannedGame> ScanFolders(ILogger log)
    {
        var systemRoot = Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.Windows)) ?? @"C:\";
        var folderNames = GameFolderNames;
        foreach (var drive in DriveInfo.GetDrives())
        {
            if (drive.DriveType != DriveType.Fixed) continue;
            string root;
            try { if (!drive.IsReady) continue; root = drive.RootDirectory.FullName; }
            catch { continue; }

            if (!string.Equals(root, systemRoot, StringComparison.OrdinalIgnoreCase))
            {
                string[] tops;
                try { tops = Directory.GetDirectories(root); }
                catch { tops = []; }
                foreach (var top in tops)
                {
                    var name = Path.GetFileName(top);
                    if (RootSkip.Contains(name) || name.StartsWith('.') || name.StartsWith('$')) continue;
                    if (Array.Exists(folderNames, f => string.Equals(f, name, StringComparison.OrdinalIgnoreCase))) continue;
                    try { if ((File.GetAttributes(top) & (FileAttributes.Hidden | FileAttributes.System)) != 0) continue; }
                    catch { continue; }
                    var game = TryFolderGame(top, log, requireNameMatch: true);
                    if (game is not null) yield return game;

                    // D:\diskda\game\<o'yin> — ixtiyoriy papka ichidagi standart o'yin papkasi
                    foreach (var folder in folderNames)
                    {
                        var nestedDir = Path.Combine(top, folder);
                        if (!Directory.Exists(nestedDir)) continue;
                        string[] nestedSubs;
                        try { nestedSubs = Directory.GetDirectories(nestedDir); }
                        catch { continue; }
                        foreach (var sub in nestedSubs)
                        {
                            var nestedGame = TryFolderGame(sub, log);
                            if (nestedGame is not null) yield return nestedGame;
                        }
                    }
                }
            }

            foreach (var folder in folderNames)
            {
                var dir = Path.Combine(root, folder);
                if (!Directory.Exists(dir)) continue;
                string[] subs;
                try { subs = Directory.GetDirectories(dir); }
                catch { continue; }
                foreach (var sub in subs)
                {
                    ScannedGame? game = TryFolderGame(sub, log);
                    if (game is not null) yield return game;
                }
            }
        }
    }

    /// <param name="requireNameMatch">Disk ildizidagi papka: exe nomi papka nomiga o'xshamasa — o'yin deb olinmaydi
    /// (D:\Hujjatlar ichidagi tasodifiy setup.exe katalogga tushmasin)</param>
    private static ScannedGame? TryFolderGame(string dir, ILogger log, bool requireNameMatch = false)
    {
        try
        {
            var name = Path.GetFileName(dir.TrimEnd(Path.DirectorySeparatorChar));
            if (string.IsNullOrWhiteSpace(name)) return null;
            var exe = BestExeForGame(dir, name, maxDepth: 3, requireNameMatch: requireNameMatch, preferRootBatch: true);
            return exe is null ? null : new ScannedGame(name, exe, "Papka");
        }
        catch (Exception e) { log.LogDebug("Papka {Dir}: {Message}", dir, e.Message); return null; }
    }

    // ---------------- Start Menu / Desktop yorliqlari (.lnk) ----------------

    /// <summary>Umumiy va foydalanuvchi Start Menu + Desktop'dagi .lnk yorliqlarining ishga tushirish faylini topadi.</summary>
    private static IEnumerable<ScannedGame> ScanShortcuts(ILogger log)
    {
        var roots = new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
            Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
        };

        var shellType = Type.GetTypeFromProgID("WScript.Shell");
        if (shellType is null) yield break;
        dynamic? shell;
        try { shell = Activator.CreateInstance(shellType); }
        catch { yield break; }
        if (shell is null) yield break;

        var seenLnk = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var root in roots)
        {
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
            string[] lnks;
            try { lnks = Directory.GetFiles(root, "*.lnk", SearchOption.AllDirectories); }
            catch { continue; }
            foreach (var lnk in lnks)
            {
                if (!seenLnk.Add(Path.GetFileName(lnk))) continue;
                var game = ResolveShortcut(shell, lnk, log);
                if (game is not null) yield return game;
            }
        }
    }

    private static ScannedGame? ResolveShortcut(dynamic shell, string lnk, ILogger log)
    {
        try
        {
            dynamic sc = shell.CreateShortcut(lnk);
            string target = sc.TargetPath as string ?? "";
            if (string.IsNullOrWhiteSpace(target)) return null;
            if (!IsLaunchFile(target)) return null;
            if (!File.Exists(target) || IsNoise(target) || IsSystemPath(target)) return null;
            var name = Path.GetFileNameWithoutExtension(lnk);
            if (string.IsNullOrWhiteSpace(name)) return null;
            // Yorliqdagi parametrlar (masalan CS 1.6: -game cstrike) ham olinadi
            string? args = (sc.Arguments as string)?.Trim();
            if (string.IsNullOrEmpty(args) || args.Length > 500) args = null;
            return new ScannedGame(name, target, "Yorliq", args);
        }
        catch (Exception e) { log.LogDebug("Yorliq {Lnk}: {Message}", lnk, e.Message); return null; }
    }

    // ---------------- Yordamchilar ----------------

    private static string? RegString(RegistryKey hive, string sub, string name)
    {
        using var key = hive.OpenSubKey(sub);
        return key?.GetValue(name) as string;
    }

    private static string? JsonStr(JsonElement e, string prop)
        => e.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static string? VdfValue(string text, string key)
    {
        var m = Regex.Match(text, "\"" + Regex.Escape(key) + "\"\\s*\"([^\"]*)\"", RegexOptions.IgnoreCase);
        return m.Success ? m.Groups[1].Value : null;
    }
}
