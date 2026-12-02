using ClubPass.Core.Config;
using ClubPass.Core.Ipc;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
using ClubPass.Core.Security;
using ClubPass.Core.State;
using ClubPass.Core.Time;

namespace ClubPass.Service;

/// <summary>
/// Xizmatning asosiy sikli: sozlamani o'qiydi, server bilan aloqani, Shell watchdog'ini va IPC'ni
/// ishga tushiradi, har soniyada holatni yangilaydi (offline'da paidUntil bo'yicha qulflash).
/// Sozlama bo'lmasa ham Shell ochiladi va ekran qulf turadi (fail-closed).
/// </summary>
internal sealed class AgentWorker(
    ILogger<AgentWorker> log,
    ILoggerFactory loggers,
    SettingsStore store,
    ShellWatchdog watchdog,
    ShellPipeServer pipe,
    SystemPolicy policy,
    HealthProbe health) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        pipe.Publish(new ShellView());
        var background = Task.WhenAll(watchdog.RunAsync(ct), pipe.RunAsync(ct));

        var settings = await LoadSettingsAsync(ct);
        if (settings is null)
        {
            await background;
            return;
        }

        var core = new AgentCore(settings.AgentKey, new StopwatchClock());
        var version = typeof(AgentWorker).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";
        var connection = new AgentConnection(
            settings.ServerUrl, settings.AgentKey, core, loggers.CreateLogger("Server"), version, health.Collect);
        core.SetServerUrl(settings.ServerUrl);

        core.ViewChanged += view =>
        {
            policy.SetTechMode(view.Mode == ShellMode.TechMode);
            pipe.Publish(view);
        };
        core.Effect += effect =>
        {
            switch (effect)
            {
                case AgentEffect.SessionEnded:
                    // Qulf ekrani chiqishi uchun biroz kutib, keyin jarayonlarni yopamiz
                    _ = Task.Delay(TimeSpan.FromSeconds(2), ct).ContinueWith(
                        _ => policy.KillUserProcesses(watchdog.ActiveSessionId, settings.KeepProcesses),
                        TaskScheduler.Default);
                    break;
                case AgentEffect.Reboot:
                    policy.Reboot();
                    break;
                case AgentEffect.Shutdown:
                    policy.Shutdown();
                    break;
            }
        };
        // Server shu tarmoqdagi o'chiq PC'ni uyg'otishni so'radi — magic packet shu kompyuterdan yuboriladi
        core.WakeRequested += mac => _ = Task.Run(
            async () =>
            {
                try
                {
                    await WakeOnLan.SendAsync(mac, ct);
                    log.LogInformation("Wake-on-LAN yuborildi: {Mac}", mac);
                }
                catch (Exception e)
                {
                    log.LogWarning("Wake-on-LAN yuborilmadi ({Mac}): {Message}", mac, e.Message);
                }
            },
            ct);
        connection.CatalogReceived += pipe.PublishCatalog;
        pipe.CommandReceived += (channel, msg) => HandleShellCommandAsync(core, connection, channel, msg, ct);
        pipe.Publish(core.View);

        log.LogInformation("Agent ishga tushdi: PC #{Number} ({Club}), server {Url}", settings.PcNumber, settings.ClubName, settings.ServerUrl);
        var ticker = TickAsync(core, ct);
        await Task.WhenAll(connection.RunAsync(ct), ticker, background);
    }

    private async Task<AgentSettings?> LoadSettingsAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (store.Load() is { } s) return s;
                log.LogError("Agent ro'yxatdan o'tmagan: {Path} yo'q. `ClubPass.Service.exe pair` bilan sozlang", store.Path);
            }
            catch (Exception e)
            {
                log.LogError("Sozlamani o'qib bo'lmadi: {Message}", e.Message);
            }
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(30), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
        return null;
    }

    private static async Task TickAsync(AgentCore core, CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        try
        {
            while (await timer.WaitForNextTickAsync(ct)) core.Tick();
        }
        catch (OperationCanceledException)
        {
        }
    }

    private async Task HandleShellCommandAsync(
        AgentCore core, AgentConnection connection, IpcChannel channel, IpcEnvelope msg, CancellationToken ct)
    {
        switch (msg.Type)
        {
            case ShellMessage.EndSession:
                var ok = core.SessionToEnd() is { } sessionId && await SafeEnd(connection, sessionId, ct);
                await channel.SendAsync(ServiceMessage.EndResult, new EndResultData(ok), ct);
                break;
            case ShellMessage.TechModeEnter:
                var pin = IpcChannel.Read<TechModeEnterData>(msg)?.Pin ?? "";
                var result = core.EnterTechMode(pin);
                log.LogWarning("Texnik rejimga kirish urinishi: {Result}", result);
                await channel.SendAsync(ServiceMessage.PinResult, new PinResultData(result == PinCheckResult.Ok, result.ToString()), ct);
                break;
            case ShellMessage.TechModeExit:
                core.ExitTechMode();
                break;
            case ShellMessage.OrderCreate:
                var request = IpcChannel.Read<OrderRequestData>(msg);
                var orderSessionId = core.View.SessionId;
                OrderResultData orderResult;
                if (request is null || orderSessionId is null)
                {
                    orderResult = new OrderResultData(false, "Faol sessiya yo'q");
                }
                else
                {
                    try
                    {
                        var ack = await connection.CreateOrderAsync(
                            new OrderCreatePayload(orderSessionId, request.PayMethod, request.Items, request.Note), ct);
                        orderResult = new OrderResultData(ack.Ok, ack.Error);
                    }
                    catch (Exception e)
                    {
                        log.LogWarning("Buyurtma yuborilmadi: {Message}", e.Message);
                        orderResult = new OrderResultData(false, "Server javob bermadi");
                    }
                }
                await channel.SendAsync(ServiceMessage.OrderResult, orderResult, ct);
                break;
        }
    }

    private async Task<bool> SafeEnd(AgentConnection connection, string sessionId, CancellationToken ct)
    {
        try
        {
            return await connection.RequestEndAsync(sessionId, ct);
        }
        catch (Exception e)
        {
            log.LogWarning("Sessiyani tugatib bo'lmadi: {Message}", e.Message);
            return false;
        }
    }
}
