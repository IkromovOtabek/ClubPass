using ClubPass.Core.Config;
using ClubPass.Core.Ipc;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;
using ClubPass.Core.Security;
using ClubPass.Core.State;
using ClubPass.Core.Time;
using ClubPass.Core.Update;

namespace ClubPass.Service;

/// <summary>
/// Xizmatning asosiy sikli: sozlamani o'qiydi, server bilan aloqani, Shell watchdog'ini va IPC'ni
/// ishga tushiradi, har soniyada holatni yangilaydi (offline'da paidUntil bo'yicha qulflash).
/// Sozlama bo'lmasa ham Shell ochiladi va ekran qulf turadi (fail-closed).
/// Kalit yo'q, lekin qurilma identifikatori bor (`enroll`) — avval ulanish (admin tasdig'i) kutiladi,
/// kalit kelgach shu jarayonda oddiy ish rejimiga o'tiladi.
/// </summary>
internal sealed class AgentWorker(
    ILogger<AgentWorker> log,
    ILoggerFactory loggers,
    SettingsStore store,
    ShellWatchdog watchdog,
    ShellPipeServer pipe,
    SystemPolicy policy,
    AppGuard guard,
    SecurityStore securityStore,
    HealthProbe health,
    HardwareInfo hardware) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        pipe.Publish(new ShellView());
        var background = Task.WhenAll(watchdog.RunAsync(ct), pipe.RunAsync(ct));

        var settings = await LoadSettingsAsync(ct);
        if (settings is not null && !settings.HasAgentKey) settings = await EnrollAsync(settings, ct);
        if (settings is null)
        {
            await background;
            return;
        }

        var core = new AgentCore(settings.AgentKey, new StopwatchClock());
        // Server bilan aloqa bo'lmasa ham oxirgi siyosat darhol ishlaydi
        var stored = securityStore.Load();
        core.RestoreSecurity(stored);
        policy.SetSecurity(stored, pinConfigured: false);
        core.SecurityChanged += p =>
        {
            try
            {
                securityStore.Save(p);
            }
            catch (Exception e)
            {
                log.LogWarning("Xavfsizlik siyosati saqlanmadi: {Message}", e.Message);
            }
            policy.SetSecurity(p, core.View.PinConfigured);
            log.LogInformation("Yangi xavfsizlik siyosati qo'llandi");
        };
        var version = typeof(AgentWorker).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";
        var connection = new AgentConnection(
            settings.ServerUrl, settings.AgentKey, core, loggers.CreateLogger("Server"), version, health.Collect, hardware.Collect,
            () => GameScanner.Scan(loggers.CreateLogger("GameScanner")));
        core.SetServerUrl(settings.ServerUrl);

        core.ViewChanged += view =>
        {
            policy.SetTechMode(view.Mode == ShellMode.TechMode);
            policy.SetSecurity(core.Security, view.PinConfigured);
            pipe.Publish(view);
        };
        core.Effect += effect =>
        {
            switch (effect)
            {
                case AgentEffect.SessionEnded:
                    _ = CleanupAfterLockAsync(core, watchdog.ActiveSessionId, settings.KeepProcesses, ct);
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
        core.ScreenshotRequested += id =>
        {
            log.LogWarning("Admin ekran rasmini so'radi ({RequestId})", id);
            if (!pipe.RequestScreenshot(id))
                _ = connection.SendScreenshotAsync(new AgentScreenshotPayload(id, Error: "Ekran oynasi (Shell) ulanmagan"));
        };
        // Jonli ekran: oqim va kiritish foydalanuvchi sessiyasida (Shell) bajariladi
        connection.ScreenStreamRequested += p =>
        {
            if (!pipe.SendToShell(ServiceMessage.ScreenStream, p))
            {
                _ = connection.SendScreenStatusAsync(new AgentScreenStatusPayload(
                    ScreenState.Error, ScreenError.NoShell, "Ekran oynasi (Shell) ulanmagan"));
            }
        };
        connection.ScreenStopRequested += () => pipe.SendToShell(ServiceMessage.ScreenStop, new { });
        connection.InputRequested += p => pipe.SendToShell(ServiceMessage.Input, p);
        core.KillProcessRequested += exe => _ = Task.Run(() => policy.KillByName(watchdog.ActiveSessionId, exe), ct);
        // Masofadan yangilash: mijoz o'tirgan / texnik rejim paytida kutadi
        AgentInstaller.Cleanup(log);
        var updater = new AgentUpdater(
            settings.ServerUrl,
            version,
            AgentInstaller.WorkDir,
            busy: () => core.View.Mode is ShellMode.InSession or ShellMode.TechMode or ShellMode.AdminUnlocked or ShellMode.Paused,
            install: (zip, ver, token) => AgentInstaller.InstallAsync(zip, ver, log, token),
            report: connection.SendUpdateStatusAsync,
            log);
        connection.UpdateRequested += p => updater.Request(p, ct);
        connection.CatalogReceived += pipe.PublishCatalog;
        connection.CatalogReceived += guard.SetCatalog;
        core.ChatChanged += pipe.PublishChat;
        pipe.CommandReceived += (channel, msg) => HandleShellCommandAsync(core, connection, channel, msg, ct);
        pipe.Publish(core.View);

        log.LogInformation("Agent ishga tushdi: PC #{Number} ({Club}), server {Url}", settings.PcNumber, settings.ClubName, settings.ServerUrl);
        var ticker = TickAsync(core, ct);
        var apps = AppMonitorAsync(core, connection, settings.KeepProcesses, ct);
        await Task.WhenAll(connection.RunAsync(ct), ticker, apps, background);
    }

    private async Task CleanupAfterLockAsync(
        AgentCore core, int userSessionId, IReadOnlyList<string>? keepProcesses, CancellationToken ct)
    {
        if (userSessionId <= 0) return;
        try
        {
            // Qulf ekrani chiqqach, faqat o'sha Windows sessiyasidagi jarayonlar yopiladi.
            await Task.Delay(TimeSpan.FromSeconds(2), ct);
            core.CleanupIfLocked(() =>
            {
                if (!ct.IsCancellationRequested && watchdog.ActiveSessionId == userSessionId)
                    policy.KillUserProcesses(userSessionId, keepProcesses);
            });
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
        catch (Exception e)
        {
            log.LogWarning("Sessiyadan keyingi tozalash bajarilmadi: {Message}", e.Message);
        }
    }

    private async Task<AgentSettings?> LoadSettingsAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (store.Load() is { } s && (s.HasAgentKey || s.HasDeviceIdentity)) return s;
                log.LogError("Agent ro'yxatdan o'tmagan: {Path} yo'q. `ClubPass.Service.exe pair` yoki `enroll` bilan sozlang", store.Path);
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

    /// <summary>
    /// Admin tasdig'ini kutish: holat qulf ekraniga (ulanish kodi / "kuting" / "rad etildi") yuboriladi.
    /// Tasdiqlanganda kalit darhol saqlanadi va kalitli sozlama qaytadi; to'xtatilsa null.
    /// </summary>
    private async Task<AgentSettings?> EnrollAsync(AgentSettings settings, CancellationToken ct)
    {
        log.LogInformation("Kompyuter hali klubga ulanmagan — ulanish kutilmoqda ({Mode}), server {Url}",
            settings.EnrollToken is null ? "ulanish kodi" : "token", settings.ServerUrl);
        var info = SafeInfo();
        pipe.Publish(ShellView.ForEnrollment(new EnrollProgress(null, false, null), info, settings.ServerUrl));

        using var client = new EnrollmentClient(settings.ServerUrl);
        var current = settings;
        var runner = new EnrollmentRunner(
            client,
            new EnrollIdentity(settings.DeviceId!, settings.DeviceSecret, settings.EnrollToken),
            () => info = hardware.Collect(),
            () =>
            {
                current = current.WithNewDeviceIdentity();
                TrySave(current);
                return new EnrollIdentity(current.DeviceId!, current.DeviceSecret, current.EnrollToken);
            },
            loggers.CreateLogger("Enroll"));
        runner.Progress += p => pipe.Publish(ShellView.ForEnrollment(p, info, current.ServerUrl));

        AgentEnrollState approved;
        try
        {
            approved = await runner.RunAsync(ct);
        }
        catch (OperationCanceledException)
        {
            return null;
        }

        // Kalit faqat bir marta beriladi — boshqa ishdan oldin saqlanadi
        var result = current with
        {
            AgentKey = approved.AgentKey!,
            PcId = approved.PcId,
            PcNumber = approved.PcNumber,
            ClubName = approved.ClubName,
            EnrollToken = null,
        };
        if (!TrySave(result))
            log.LogError("Agent kaliti saqlanmadi — xizmat qayta ishga tushsa kompyuterni qayta ulash kerak bo'ladi");
        log.LogInformation("Kompyuter ulandi: PC #{Number} ({Club})", approved.PcNumber, approved.ClubName);
        return result;
    }

    private DeviceInfo SafeInfo()
    {
        try
        {
            return hardware.Collect();
        }
        catch (Exception e)
        {
            log.LogWarning("Kompyuter ma'lumoti yig'ilmadi: {Message}", e.Message);
            return new DeviceInfo { Hostname = Environment.MachineName };
        }
    }

    private bool TrySave(AgentSettings s)
    {
        try
        {
            store.Save(s);
            return true;
        }
        catch (Exception e)
        {
            log.LogError("Sozlama saqlanmadi: {Message}", e.Message);
            return false;
        }
    }

    /// <summary>
    /// Har 2 soniyada jarayonlar nazorati (<see cref="AppGuard"/>: taqiqlangan, tizim vositalari, allowlist —
    /// texnik rejimdan tashqari), har daqiqada
    /// ishlayotgan dasturlar ro'yxatini serverga yuboradi (statistika va admin ro'yxati).
    /// </summary>
    private async Task AppMonitorAsync(
        AgentCore core, AgentConnection connection, IReadOnlyList<string>? keep, CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        var n = 0;
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
            {
                var sessionId = watchdog.ActiveSessionId;
                try
                {
                    if (core.View.Mode != ShellMode.TechMode) guard.Enforce(sessionId, policy.GuardPolicy, core.BlockedApps);
                    if (++n % 30 == 0)
                        await connection.SendAppUsageAsync(
                            SystemPolicy.UserApps(sessionId, keep ?? Core.Processes.ProcessPolicy.DefaultAllowList));
                }
                catch (Exception e)
                {
                    log.LogWarning("Dasturlar nazorati xatosi: {Message}", e.Message);
                }
            }
        }
        catch (OperationCanceledException)
        {
        }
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
            case ShellMessage.CodeLogin:
                await channel.SendAsync(
                    ServiceMessage.CodeLoginResult, await CodeLoginAsync(core, connection, IpcChannel.Read<CodeLoginData>(msg)?.Code, ct), ct);
                break;
            case ShellMessage.ChatOpen:
                core.SetChatOpen(true);
                try
                {
                    await connection.ChatHistoryAsync(ct);
                }
                catch (Exception e)
                {
                    log.LogWarning("Suhbat tarixi olinmadi: {Message}", e.Message);
                }
                break;
            case ShellMessage.ChatClose:
                core.SetChatOpen(false);
                break;
            case ShellMessage.GpuPanelOpen:
                policy.AllowControlPanelBriefly(TimeSpan.FromSeconds(20));
                break;
            case ShellMessage.ScreenStatus:
                if (IpcChannel.Read<AgentScreenStatusPayload>(msg) is { } screen)
                    await connection.SendScreenStatusAsync(screen);
                break;
            case ShellMessage.ScreenshotResult:
                if (IpcChannel.Read<ScreenshotResultData>(msg) is { } shot)
                {
                    await connection.SendScreenshotAsync(
                        new AgentScreenshotPayload(
                            shot.RequestId, shot.Image, shot.Width, shot.Height, shot.Error, shot.Method, shot.Note));
                }
                break;
            case ShellMessage.ChatSend:
                var chat = IpcChannel.Read<ChatSendData>(msg);
                ChatResultData chatResult;
                if (chat is null || core.View.Mode != ShellMode.InSession)
                {
                    chatResult = new ChatResultData(false, chat?.IsCall ?? false, "Faol sessiya yo'q", null);
                }
                else
                {
                    try
                    {
                        var ack = await connection.ChatSendAsync(chat.Body, chat.IsCall, ct);
                        chatResult = new ChatResultData(ack.Ok, chat.IsCall, ack.Error, ack.Status);
                    }
                    catch (Exception e)
                    {
                        log.LogWarning("Chat xabari yuborilmadi: {Message}", e.Message);
                        chatResult = new ChatResultData(false, chat.IsCall, null, null);
                    }
                }
                await channel.SendAsync(ServiceMessage.ChatResult, chatResult, ct);
                break;
        }
    }

    /// <summary>Kod faqat qulf ekranida (QR ko'rsatiladigan holatda) qabul qilinadi</summary>
    private async Task<CodeLoginResultData> CodeLoginAsync(AgentCore core, AgentConnection connection, string? code, CancellationToken ct)
    {
        if (!CodeLogin.IsValid(code)) return new CodeLoginResultData(CodeLoginOutcome.InvalidFormat, null);
        if (core.View.Mode != ShellMode.Locked) return new CodeLoginResultData(CodeLoginOutcome.Rejected, null);
        try
        {
            var ack = await connection.CodeLoginAsync(code!, ct);
            var outcome = CodeLogin.Classify(ack);
            log.LogInformation("Kod bilan kirish: {Outcome}", outcome);
            return new CodeLoginResultData(outcome, outcome == CodeLoginOutcome.Rejected ? ack.Error : null);
        }
        catch (Exception e)
        {
            log.LogWarning("Kod bilan kirib bo'lmadi: {Message}", e.Message);
            return new CodeLoginResultData(CodeLoginOutcome.Offline, null);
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
