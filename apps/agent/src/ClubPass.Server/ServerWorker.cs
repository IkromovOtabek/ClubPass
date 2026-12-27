namespace ClubPass.Server;

/// <summary>Hammasini tartib bilan ishga tushiradi; IP o'zgarsa unga bog'liq jarayonlarni yangilaydi</summary>
internal sealed class ServerWorker(ServerLayout layout, ILoggerFactory loggers) : BackgroundService
{
    private static readonly TimeSpan IpCheck = TimeSpan.FromSeconds(20);
    private readonly ILogger _log = loggers.CreateLogger("Server");
    private readonly List<ManagedProcess> _running = [];

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try
        {
            var secrets = ServerSecrets.LoadOrCreate(layout.SecretsFile);
            foreach (var dir in new[] { layout.AppData, layout.Logs, Path.Combine(layout.DataDir, "garnet"), Path.Combine(layout.DataDir, "caddy") })
                Directory.CreateDirectory(dir);

            _log.LogInformation("Baza kutilmoqda…");
            await ManagedProcess.WaitPortAsync(ServerLayout.DbPort, ct);
            await StartAsync(ServerStack.Cache(layout), ct);
            await MigrateAsync(secrets, ct);
            await StartAsync(ServerStack.Admin(layout), ct);

            var ip = await WaitIpAsync(secrets, ct);
            await StartIpBoundAsync(secrets, ip, ct);
            _ = new BackupService(layout, loggers.CreateLogger("Zaxira")).RunDailyAsync(ct);

            string? candidate = null;
            while (true)
            {
                await Task.Delay(IpCheck, ct);
                var now = CurrentIp(secrets);
                // Ikki marta ketma-ket bir xil yangi IP — tarmoq bir zumga uzilganda server qayta yonmasin
                if (now is null || now == ip)
                {
                    candidate = null;
                    continue;
                }
                if (now != candidate)
                {
                    candidate = now;
                    continue;
                }
                _log.LogWarning("Server IP'si o'zgardi: {Old} → {New}. Kompyuterlar eski manzilga ulanadi — IP'ni doimiy qiling", ip, now);
                ip = now;
                candidate = null;
                await StopAsync(IpBound);
                await StartIpBoundAsync(secrets, ip, ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // xizmat to'xtatildi
        }
        finally
        {
            await StopAsync(_ => true);
        }
    }

    private static readonly HashSet<string> IpBoundNames = ["api", "caddy", "mediamtx"];
    private static bool IpBound(ManagedProcess p) => IpBoundNames.Contains(p.Name);

    private async Task StartIpBoundAsync(ServerSecrets secrets, string ip, CancellationToken ct)
    {
        await StartAsync(ServerStack.Api(layout, secrets, ip), ct);
        await StartAsync(ServerStack.Media(layout, secrets, ip), ct);
        await StartAsync(ServerStack.Caddy(layout, ip), ct);
        _log.LogInformation("Klub serveri tayyor: panel https://{Ip}, kompyuterlar http://{Ip}:{Port}", ip, ip, ServerLayout.ApiPort);
    }

    private async Task StartAsync(ProcessSpec spec, CancellationToken ct)
    {
        var p = new ManagedProcess(spec, layout.Logs, _log);
        _running.Add(p);
        p.Start();
        if (spec.ReadyPort is { } port) await ManagedProcess.WaitPortAsync(port, ct);
        _log.LogInformation("{Name} ishga tushdi", spec.Name);
    }

    private async Task StopAsync(Func<ManagedProcess, bool> which)
    {
        // Teskari tartibda: avval kirish nuqtalari, oxirida Garnet
        foreach (var p in _running.Where(which).Reverse().ToList())
        {
            await p.DisposeAsync();
            _running.Remove(p);
        }
    }

    private async Task MigrateAsync(ServerSecrets secrets, CancellationToken ct)
    {
        while (true)
        {
            var code = await ManagedProcess.RunOnceAsync(ServerStack.Migrate(layout, secrets), layout.Logs, ct);
            if (code == 0) return;
            _log.LogError("Baza yangilanmadi (kod {Code}), batafsil: {Log}", code, Path.Combine(layout.Logs, "migrate.log"));
            await Task.Delay(TimeSpan.FromSeconds(15), ct);
        }
    }

    private static string? CurrentIp(ServerSecrets secrets) =>
        string.IsNullOrWhiteSpace(secrets.ServerIp) ? LanAddress.Detect() : secrets.ServerIp;

    private async Task<string> WaitIpAsync(ServerSecrets secrets, CancellationToken ct)
    {
        for (var warned = false; ; warned = true)
        {
            if (CurrentIp(secrets) is { } ip) return ip;
            if (!warned) _log.LogWarning("Lokal tarmoq topilmadi — kabel yoki Wi-Fi ulanishi kutilmoqda");
            await Task.Delay(TimeSpan.FromSeconds(3), ct);
        }
    }
}
