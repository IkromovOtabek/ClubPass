using System.Text.Json;
using System.Text.RegularExpressions;
using ClubPass.Core.Protocol;
using Microsoft.Win32;

namespace ClubPass.Service;

/// <summary>
/// Kompyuterga o'rnatilgan o'yinlarni topadi: Steam (libraryfolders.vdf + appmanifest),
/// Epic Games (manifests), Riot (standart yo'llar). Har manba alohida try/catch bilan —
/// biri yiqilsa qolganlari ishlayveradi. Faqat Windows'da haqiqiy natija beradi.
/// Natija adminga `agent.gamesScanResult` bilan boradi, exe yo'li tuzatilishi mumkin.
/// </summary>
internal static class GameScanner
{
    /// <summary>O'yin exe'si bo'lmagan yordamchi fayllar (nom ichida uchrasa — tashlanadi)</summary>
    private static readonly string[] ExeNoise =
    {
        "unins", "uninstall", "setup", "vcredist", "vc_redist", "dxsetup", "dxwebsetup",
        "directx", "dotnet", "crashhandler", "crashreport", "crashpad", "redist",
        "cefprocess", "subprocess", "notification_helper", "touchup", "handler",
        "updater", "report", "diagnostic", "benchmark",
    };

    public static IReadOnlyList<ScannedGame> Scan(ILogger log)
    {
        var found = new List<ScannedGame>();
        TryAdd(log, "Steam", () => ScanSteam(log), found);
        TryAdd(log, "Epic", () => ScanEpic(log), found);
        TryAdd(log, "Riot", () => ScanRiot(), found);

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

    /// <summary>Katalogdagi eng katta (yordamchi bo'lmagan) .exe — odatda o'yin exe'si</summary>
    private static string? BestExe(string dir)
    {
        string? best = null;
        long bestSize = -1;
        foreach (var exe in EnumerateExes(dir, maxDepth: 3))
        {
            var name = Path.GetFileNameWithoutExtension(exe).ToLowerInvariant();
            if (Array.Exists(ExeNoise, n => name.Contains(n))) continue;
            long size;
            try { size = new FileInfo(exe).Length; }
            catch { continue; }
            if (size > bestSize) { bestSize = size; best = exe; }
        }
        return best;
    }

    private static IEnumerable<string> EnumerateExes(string root, int maxDepth)
    {
        var stack = new Stack<(string Dir, int Depth)>();
        stack.Push((root, 0));
        while (stack.Count > 0)
        {
            var (dir, depth) = stack.Pop();
            string[] files;
            try { files = Directory.GetFiles(dir, "*.exe"); }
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
