using System.Diagnostics;
using System.IO.Compression;
using Microsoft.Extensions.Logging;

namespace ClubPass.Service;

/// <summary>
/// Tekshirilgan arxivni ochib, upgrade.ps1'ni SYSTEM nomidan bir martalik vazifa (schtasks) bilan
/// ishga tushiradi: skript shu xizmatni to'xtatadi, fayllarni almashtiradi va qayta yoqadi — shuning
/// uchun u xizmat jarayonidan tashqarida ishlashi kerak. Papka ProgramData\ClubPass ostida
/// (faqat SYSTEM va adminlar yoza oladi) — ochilgan skriptni oddiy foydalanuvchi almashtira olmaydi.
/// </summary>
internal static class AgentInstaller
{
    public const string TaskName = "ClubPassAgentUpdate";

    public static string WorkDir => Path.Combine(Paths.DataDir, "update");

    public static async Task InstallAsync(string zipPath, string version, ILogger log, CancellationToken ct)
    {
        var dir = Path.Combine(WorkDir, version);
        if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
        ZipFile.ExtractToDirectory(zipPath, dir, overwriteFiles: true);
        var script = Directory.EnumerateFiles(dir, "upgrade.ps1", SearchOption.AllDirectories).FirstOrDefault()
            ?? throw new InvalidDataException("Arxivda upgrade.ps1 yo'q");
        if (!File.Exists(Path.Combine(Path.GetDirectoryName(script)!, "ClubPass.Service.exe")))
            throw new InvalidDataException("Arxivda ClubPass.Service.exe yo'q");

        var log1 = Path.Combine(Paths.DataDir, "update.log");
        var command = $"powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"{script}\" -LogFile \"{log1}\"";
        if (command.Length > 260) throw new InvalidOperationException("Yangilash buyrug'i juda uzun: " + command.Length);

        // /ST o'tib ketgan vaqt — vazifa faqat /Run bilan ishga tushadi
        await RunAsync("schtasks.exe", ["/Create", "/TN", TaskName, "/RU", "SYSTEM", "/RL", "HIGHEST", "/SC", "ONCE",
            "/ST", "00:00", "/F", "/TR", command], ct);
        await RunAsync("schtasks.exe", ["/Run", "/TN", TaskName], ct);
        log.LogWarning("Yangilash vazifasi ishga tushdi: {Script}", script);
    }

    /// <summary>
    /// Eski yangilanish fayllarini tozalash (ishga tushganda). Yangi xizmatni upgrade.ps1 o'zi yoqadi va
    /// shu papkadan hali ishlayotgan bo'ladi — faqat 1 soatdan eskilari o'chiriladi.
    /// </summary>
    public static void Cleanup(ILogger log)
    {
        if (!Directory.Exists(WorkDir)) return;
        var cutoff = DateTime.UtcNow.AddHours(-1);
        foreach (var entry in new DirectoryInfo(WorkDir).EnumerateFileSystemInfos())
        {
            try
            {
                if (entry.LastWriteTimeUtc > cutoff) continue;
                if (entry is DirectoryInfo d) d.Delete(recursive: true);
                else entry.Delete();
            }
            catch (Exception e)
            {
                log.LogDebug("Yangilanish fayli o'chirilmadi ({Name}): {Message}", entry.Name, e.Message);
            }
        }
    }

    private static async Task RunAsync(string file, string[] args, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(file)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi) ?? throw new InvalidOperationException(file + " ishga tushmadi");
        var stderr = p.StandardError.ReadToEndAsync(ct);
        await p.StandardOutput.ReadToEndAsync(ct);
        await p.WaitForExitAsync(ct);
        if (p.ExitCode != 0)
            throw new InvalidOperationException($"{file} {args[0]}: kod {p.ExitCode} {(await stderr).Trim()}");
    }
}
