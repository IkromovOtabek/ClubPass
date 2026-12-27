using System.IO.Compression;

namespace ClubPass.Server;

/// <summary>Baza, litsenziya holati va sirlar bitta zip'da; oxirgi 30 tasi saqlanadi</summary>
internal sealed class BackupService(ServerLayout layout, ILogger log)
{
    private const int Keep = 30;
    private static readonly TimeSpan DailyAt = new(5, 30, 0);

    public static DateTime NextRun(DateTime now) => now.TimeOfDay < DailyAt ? now.Date + DailyAt : now.Date.AddDays(1) + DailyAt;

    /// <summary>Kompyuter kechasi o'chiq bo'lsa ham: oxirgi zaxira 24 soatdan eski bo'lsa darhol olinadi</summary>
    public async Task RunDailyAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var last = Files().FirstOrDefault()?.LastWriteTime;
                if (last is null || DateTime.Now - last > TimeSpan.FromHours(24)) await CreateAsync(ct);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError("Zaxira olinmadi: {Message}", e.Message);
                await Task.Delay(TimeSpan.FromMinutes(30), ct);
                continue;
            }
            var wait = NextRun(DateTime.Now) - DateTime.Now;
            // Uyqudan uyg'onganda ham kechikmasin — bo'lib-bo'lib kutamiz
            await Task.Delay(wait < TimeSpan.FromHours(1) ? wait + TimeSpan.FromSeconds(1) : TimeSpan.FromHours(1), ct);
            if (wait < TimeSpan.FromHours(1)) await TryCreateAsync(ct);
        }
    }

    private async Task TryCreateAsync(CancellationToken ct)
    {
        try
        {
            await CreateAsync(ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogError("Zaxira olinmadi: {Message}", e.Message);
        }
    }

    public async Task<string> CreateAsync(CancellationToken ct)
    {
        var secrets = ServerSecrets.Load(layout.SecretsFile);
        Directory.CreateDirectory(layout.Backups);
        var file = Path.Combine(layout.Backups, $"clubpass-{DateTime.Now:yyyyMMdd-HHmmss}.zip");
        var dump = file + ".dump";
        try
        {
            await PgAsync("pg_dump", ["-Fc", "-f", dump, "clubpass"], secrets, ct);
            using (var zip = ZipFile.Open(file + ".tmp", ZipArchiveMode.Create))
            {
                zip.CreateEntryFromFile(dump, "db.dump", CompressionLevel.NoCompression);
                zip.CreateEntryFromFile(layout.SecretsFile, "server.json");
                var license = Path.Combine(layout.AppData, "local-server.json");
                if (File.Exists(license)) zip.CreateEntryFromFile(license, "local-server.json");
            }
            File.Move(file + ".tmp", file);
        }
        finally
        {
            File.Delete(dump);
            File.Delete(file + ".tmp");
        }
        foreach (var old in Files().Skip(Keep)) old.Delete();
        if (!string.IsNullOrWhiteSpace(secrets.BackupCopyDir))
        {
            if (Directory.Exists(secrets.BackupCopyDir)) File.Copy(file, Path.Combine(secrets.BackupCopyDir, Path.GetFileName(file)), true);
            else log.LogWarning("Zaxira nusxasi yozilmadi: {Dir} topilmadi", secrets.BackupCopyDir);
        }
        log.LogInformation("Zaxira: {File}", file);
        return file;
    }

    /// <summary>
    /// Bazani va litsenziya holatini zaxiradan tiklaydi (xizmat to'xtatilgan bo'lishi kerak). Sirlar joriy
    /// serverniki qoladi, faqat JWT/media siri zaxiradan: TOTP va kamera parollari shu kalit bilan shifrlangan.
    /// </summary>
    public async Task RestoreAsync(string file, CancellationToken ct)
    {
        var current = ServerSecrets.Load(layout.SecretsFile);
        var tmp = Directory.CreateTempSubdirectory("clubpass-restore").FullName;
        try
        {
            ZipFile.ExtractToDirectory(file, tmp);
            var saved = ServerSecrets.Load(Path.Combine(tmp, "server.json"));
            await PgAsync("pg_restore", ["-d", "clubpass", "--clean", "--if-exists", "--single-transaction", Path.Combine(tmp, "db.dump")], current, ct);
            Directory.CreateDirectory(layout.AppData);
            var license = Path.Combine(tmp, "local-server.json");
            if (File.Exists(license)) File.Copy(license, Path.Combine(layout.AppData, "local-server.json"), true);
            ServerSecrets.Save(layout.SecretsFile, current with { JwtSecret = saved.JwtSecret, MediaSecret = saved.MediaSecret });
        }
        finally
        {
            Directory.Delete(tmp, true);
        }
    }

    private IEnumerable<FileInfo> Files() =>
        Directory.Exists(layout.Backups)
            ? new DirectoryInfo(layout.Backups).GetFiles("clubpass-*.zip").OrderByDescending(f => f.Name, StringComparer.Ordinal)
            : [];

    private async Task PgAsync(string tool, string[] args, ServerSecrets secrets, CancellationToken ct)
    {
        var spec = new ProcessSpec(
            tool,
            layout.Tool("pgsql", "bin", tool),
            ["-h", "127.0.0.1", "-p", $"{ServerLayout.DbPort}", "-U", "clubpass", .. args],
            layout.DataDir,
            new Dictionary<string, string> { ["PGPASSWORD"] = secrets.DbPassword });
        var code = await ManagedProcess.RunOnceAsync(spec, layout.Logs, ct);
        if (code != 0) throw new InvalidOperationException($"{tool} xatosi (kod {code}), batafsil: {Path.Combine(layout.Logs, tool + ".log")}");
    }
}
