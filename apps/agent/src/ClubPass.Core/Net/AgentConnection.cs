using ClubPass.Core.Cameras;
using ClubPass.Core.Games;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;
using Microsoft.Extensions.Logging;
using SocketIO.Serializer.SystemTextJson;
using SocketIOClient;
using SocketIOClient.Transport;

namespace ClubPass.Core.Net;

/// <summary>
/// Server bilan Socket.IO aloqasi: hodisalarni <see cref="AgentCore"/>ga uzatadi, heartbeat yuboradi,
/// uzilsa o'zi qayta ulanadi (1 s → 10 s gacha oshib boruvchi kutish, tasodifiy siljish bilan).
/// </summary>
public sealed class AgentConnection
{
    // Server qisqa uzilishda sessiyani 3 daqiqa ochiq ushlaydi — agent tez qaytishi kerak
    private static readonly TimeSpan MaxBackoff = TimeSpan.FromSeconds(10);

    /// <summary>
    /// Ulanish va `agent.ready` uchun chegara. Kutubxonaning ConnectionTimeout'i server so'rovni qabul qilib,
    /// javob bermasa ishlamaydi — agent abadiy osilib qolardi.
    /// </summary>
    internal TimeSpan ConnectTimeout { get; init; } = TimeSpan.FromSeconds(20);

    /// <summary>Shuncha vaqt heartbeat javobsiz qolsa aloqa o'lik (jim uzilish) — qayta ulanamiz</summary>
    internal TimeSpan SilenceTimeout { get; init; } = TimeSpan.FromSeconds(AgentProtocol.HeartbeatSec * 3);

    internal TimeSpan HeartbeatInterval { get; init; } = TimeSpan.FromSeconds(AgentProtocol.HeartbeatSec);

    private static readonly TimeSpan CloseTimeout = TimeSpan.FromSeconds(5);

    private readonly string _serverUrl;
    private readonly string _agentKey;
    private readonly AgentCore _core;
    private readonly ILogger _log;
    private readonly string _version;
    private readonly Func<int?, AgentHealthPayload>? _health;
    private readonly Func<DeviceInfo> _deviceInfo;
    private readonly Func<IReadOnlyList<ScannedGame>>? _gameScanner;
    private SocketIOClient.SocketIO? _client;
    private CancellationToken _runToken;

    /// <summary>LAN skaneri ishlayapti (bir vaqtda bittasi)</summary>
    private int _scanning;

    /// <summary>O'yin skaneri ishlayapti (bir vaqtda bittasi)</summary>
    private int _gameScanning;

    /// <summary>Kamera oqimlari (relay): aloqa uzilsa ham ijara tugaguncha davom etadi</summary>
    private readonly CameraRelay _cameras;

    /// <summary>Kamera qidiruvi ishlayapti (bir vaqtda bittasi)</summary>
    private int _discovering;

    /// <summary>Oxirgi heartbeat'ning borib-kelish vaqti (ms) — holatdagi ping</summary>
    private int? _pingMs;

    /// <param name="health">Kompyuter holati (ping beriladi); null — holat yuborilmaydi</param>
    /// <param name="deviceInfo">`agent.info` uchun kompyuter ma'lumoti; null — <see cref="DeviceInfoCollector"/></param>
    public AgentConnection(
        string serverUrl,
        string agentKey,
        AgentCore core,
        ILogger log,
        string version,
        Func<int?, AgentHealthPayload>? health = null,
        Func<DeviceInfo>? deviceInfo = null,
        Func<IReadOnlyList<ScannedGame>>? gameScanner = null)
    {
        _serverUrl = serverUrl.TrimEnd('/');
        _agentKey = agentKey;
        _core = core;
        _log = log;
        _version = version;
        _health = health;
        _deviceInfo = deviceInfo ?? (() => DeviceInfoCollector.Collect(version));
        _gameScanner = gameScanner;
        _cameras = new CameraRelay(log, SendCameraStatusAsync);
    }

    /// <summary>Holat yuborish oralig'i</summary>
    public static readonly TimeSpan HealthInterval = TimeSpan.FromSeconds(60);

    /// <summary>Launcher o'yinlari va menyu keldi (ulanganda va `catalog.updated`da)</summary>
    public event Action<CatalogPayload>? CatalogReceived;

    /// <summary>Server agentni yangilashni so'radi (`pc.agentUpdate`)</summary>
    public event Action<PcAgentUpdatePayload>? UpdateRequested;

    /// <summary>`pc.screenStream` / `pc.screenStop` / `pc.input` — xizmat Shell'ga uzatadi</summary>
    public event Action<PcScreenStreamPayload>? ScreenStreamRequested;

    public event Action? ScreenStopRequested;

    public event Action<PcInputPayload>? InputRequested;

    /// <summary>To'xtatilguncha ishlaydi.</summary>
    public async Task RunAsync(CancellationToken ct)
    {
        _runToken = ct;
        using var stopCameras = ct.Register(_cameras.Shutdown);
        var backoff = TimeSpan.FromSeconds(1);
        while (!ct.IsCancellationRequested)
        {
            var disconnected = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var client = CreateClient(disconnected, ready);
            _client = client;
            var connecting = Task.CompletedTask;
            try
            {
                // SocketIOClient ConnectAsync token'ga `tcs.SetCanceled()` callback'ini qo'yadi va olib tashlamaydi:
                // xizmat to'xtaganda u tugagan task'da otilib jarayonni yiqitardi. Ulanishdan keyin yopiladigan
                // bog'langan token — callback ro'yxatdan chiqadi (har qayta ulanishda yig'ilib ham qolmaydi).
                using (var connectCts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                {
                    // connectCts.CancelAfter emas: yuqoridagi SetCanceled taymer oqimida otilib jarayonni yiqitishi mumkin
                    connecting = client.ConnectAsync(connectCts.Token);
                    await connecting.WaitAsync(ConnectTimeout, ct).ConfigureAwait(false);
                }
                _log.LogInformation("Serverga ulandi: {Url}", _serverUrl);
                await client.EmitAsync(AgentToServer.Hello, new AgentHelloPayload(_version, Environment.MachineName))
                    .ConfigureAwait(false);

                // Ulanish ochildi, lekin server `agent.ready` bermadi (qayta ishga tushayotgan server) — qaytadan
                var first = await Task.WhenAny(ready.Task, disconnected.Task).WaitAsync(ConnectTimeout, ct).ConfigureAwait(false);
                if (first == ready.Task) backoff = TimeSpan.FromSeconds(1);

                using var heartbeat = new PeriodicTimer(HeartbeatInterval);
                var hbLoop = HeartbeatLoopAsync(client, heartbeat, disconnected, ct);
                var healthLoop = HealthLoopAsync(client, ct);
                var reason = await disconnected.Task.WaitAsync(ct).ConfigureAwait(false);
                _log.LogWarning("Aloqa uzildi: {Reason}", reason);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (TimeoutException)
            {
                _log.LogWarning("Server {Seconds} s ichida javob bermadi — qayta ulanamiz", (int)ConnectTimeout.TotalSeconds);
            }
            catch (Exception e)
            {
                _log.LogWarning("Serverga ulanib bo'lmadi: {Message}", e.Message);
            }
            finally
            {
                _client = null;
                _core.OnConnectionLost();
                await CloseAsync(client, connecting).ConfigureAwait(false);
            }

            try
            {
                // Jitter: server qayta ishga tushganda yuzlab PC bir vaqtda ulanmasin
                var jitter = TimeSpan.FromMilliseconds(Random.Shared.Next(0, 1000));
                await Task.Delay(backoff + jitter, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            backoff = TimeSpan.FromTicks(Math.Min(backoff.Ticks * 2, MaxBackoff.Ticks));
        }
    }

    /// <summary>Eski ulanishni yopadi; yopilish osilib qolsa ham qayta ulanish tsikli to'xtamaydi</summary>
    private static async Task CloseAsync(SocketIOClient.SocketIO client, Task connecting)
    {
        var close = Task.Run(async () =>
        {
            // Kechikib ochilgan eski ulanish serverda yangisining o'rnini egallamasin — tugashini kutib yopamiz
            await Task.WhenAny(connecting, Task.Delay(TimeSpan.FromMinutes(2))).ConfigureAwait(false);
            _ = connecting.Exception;
            try
            {
                await client.DisconnectAsync().ConfigureAwait(false);
            }
            catch (Exception)
            {
                // allaqachon uzilgan
            }
            try
            {
                client.Dispose();
            }
            catch (Exception)
            {
                // ulanish yarmida to'xtatilgan
            }
        });
        await Task.WhenAny(close, Task.Delay(CloseTimeout)).ConfigureAwait(false);
    }

    /// <summary>Mijoz agent ekranidagi "Tugatish"ni bosdi.</summary>
    public async Task<bool> RequestEndAsync(string sessionId, CancellationToken ct = default)
    {
        var client = _client;
        if (client is not { Connected: true }) return false;
        var ack = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        await client.EmitAsync(
            AgentToServer.SessionEndRequest,
            res => ack.TrySetResult(res.GetValue<AckPayload>(0)?.Ok == true),
            new SessionEndRequestPayload(sessionId)).ConfigureAwait(false);
        return await ack.Task.WaitAsync(TimeSpan.FromSeconds(10), ct).ConfigureAwait(false);
    }

    /// <summary>Mijoz kompyuterdan buyurtma berdi.</summary>
    public async Task<OrderAck> CreateOrderAsync(OrderCreatePayload order, CancellationToken ct = default)
    {
        var client = _client;
        if (client is not { Connected: true }) return new OrderAck(false, null, "Server bilan aloqa yo'q", null);
        var ack = new TaskCompletionSource<OrderAck>(TaskCreationOptions.RunContinuationsAsynchronously);
        await client.EmitAsync(
            AgentToServer.OrderCreate,
            res => ack.TrySetResult(res.GetValue<OrderAck>(0) ?? new OrderAck(false, null, "Bo'sh javob", null)),
            order).ConfigureAwait(false);
        var result = await ack.Task.WaitAsync(TimeSpan.FromSeconds(15), ct).ConfigureAwait(false);
        if (result is { Ok: true, Order: { } created }) _core.OnOrderUpdated(created);
        return result;
    }

    /// <summary>
    /// Qulf ekranida kassir bergan kod. Muvaffaqiyatda server odatdagi `session.start` yuboradi;
    /// aloqa yo'q bo'lsa <c>CodeLoginAck(false, null, null)</c> (<see cref="CodeLoginOutcome.Offline"/>).
    /// </summary>
    public async Task<CodeLoginAck> CodeLoginAsync(string code, CancellationToken ct = default)
    {
        if (!CodeLogin.IsValid(code)) return new CodeLoginAck(false, null, 400);
        var client = _client;
        if (client is not { Connected: true }) return new CodeLoginAck(false, null, null);
        var ack = new TaskCompletionSource<CodeLoginAck>(TaskCreationOptions.RunContinuationsAsynchronously);
        await client.EmitAsync(
            AgentToServer.CodeLogin,
            res => ack.TrySetResult(res.GetValue<CodeLoginAck>(0) ?? new CodeLoginAck(false, null, null)),
            new CodeLoginPayload(code)).ConfigureAwait(false);
        return await ack.Task.WaitAsync(TimeSpan.FromSeconds(15), ct).ConfigureAwait(false);
    }

    /// <summary>Suhbat tarixi (tab ochilganda); muvaffaqiyatda holatga yoziladi</summary>
    public Task<ChatAck> ChatHistoryAsync(CancellationToken ct = default) =>
        ChatEmitAsync(AgentToServer.ChatHistory, new { }, ct);

    /// <summary>Administratorga xabar yoki chaqiruv; javobda yangilangan tarix</summary>
    public Task<ChatAck> ChatSendAsync(string? body, bool isCall, CancellationToken ct = default)
    {
        var text = string.IsNullOrWhiteSpace(body) ? null : body.Trim();
        if (text is null && !isCall) return Task.FromResult(new ChatAck(false, null, null, 400));
        return ChatEmitAsync(AgentToServer.ChatSend, new ChatSendPayload(text, isCall), ct);
    }

    private async Task<ChatAck> ChatEmitAsync(string ev, object payload, CancellationToken ct)
    {
        var client = _client;
        if (client is not { Connected: true }) return new ChatAck(false, null, null, null);
        var ack = new TaskCompletionSource<ChatAck>(TaskCreationOptions.RunContinuationsAsynchronously);
        await client.EmitAsync(
            ev,
            res => ack.TrySetResult(res.GetValue<ChatAck>(0) ?? new ChatAck(false, null, null, null)),
            payload).ConfigureAwait(false);
        var result = await ack.Task.WaitAsync(TimeSpan.FromSeconds(15), ct).ConfigureAwait(false);
        if (result is { Ok: true, Messages: { } messages }) _core.OnChatHistory(messages);
        return result;
    }

    private async Task FetchCatalogAsync(SocketIOClient.SocketIO client)
    {
        try
        {
            await client.EmitAsync(
                AgentToServer.CatalogGet,
                res =>
                {
                    if (res.GetValue<CatalogAck>(0) is { Ok: true, Catalog: { } catalog }) CatalogReceived?.Invoke(catalog);
                },
                new { }).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogWarning("Katalog olinmadi: {Message}", e.Message);
        }
    }

    /// <summary>`agent.screenshot`: ekran rasmi yoki sabab (aloqa bo'lmasa — o'tkazib yuboriladi)</summary>
    /// <summary>Yangilanish holati (`agent.updateStatus`); aloqa yo'q bo'lsa — tashlab yuboriladi</summary>
    public async Task SendUpdateStatusAsync(AgentUpdateStatusPayload payload)
    {
        var client = _client;
        if (client is { Connected: true }) await client.EmitAsync(AgentToServer.UpdateStatus, payload).ConfigureAwait(false);
    }

    public async Task SendScreenStatusAsync(AgentScreenStatusPayload payload)
    {
        var client = _client;
        if (client is not { Connected: true }) return;
        try
        {
            await client.EmitAsync(AgentToServer.ScreenStatus, payload).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogDebug("Ekran holati yuborilmadi: {Message}", e.Message);
        }
    }

    public async Task SendScreenshotAsync(AgentScreenshotPayload payload)
    {
        var client = _client;
        if (client is not { Connected: true }) return;
        try
        {
            await client.EmitAsync(AgentToServer.Screenshot, payload).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogWarning("Ekran rasmi yuborilmadi: {Message}", e.Message);
        }
    }

    /// <summary>`agent.appUsage`: ishlayotgan dasturlar (aloqa bo'lmasa — o'tkazib yuboriladi)</summary>
    public async Task SendAppUsageAsync(IReadOnlyList<string> apps)
    {
        var client = _client;
        if (client is not { Connected: true }) return;
        try
        {
            await client.EmitAsync(AgentToServer.AppUsage, new AppUsagePayload(apps)).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogWarning("Dasturlar hisoboti yuborilmadi: {Message}", e.Message);
        }
    }

    /// <summary>`agent.info`: nom, IP, ulanish turi, apparat — har ulanishda</summary>
    private async Task SendInfoAsync(SocketIOClient.SocketIO client)
    {
        try
        {
            var info = _deviceInfo();
            if (client.Connected) await client.EmitAsync(AgentToServer.Info, info).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogWarning("Kompyuter ma'lumoti yuborilmadi: {Message}", e.Message);
        }
    }

    /// <summary>`pc.lanScan`: tarmoqni fon oqimida skanerlab, natijani `agent.lanScanResult` bilan qaytaradi</summary>
    private void StartLanScan(SocketIOClient.SocketIO client, string scanId)
    {
        if (Interlocked.Exchange(ref _scanning, 1) == 1)
        {
            _log.LogInformation("LAN skaneri allaqachon ishlayapti — {ScanId} o'tkazib yuborildi", scanId);
            return;
        }
        var ct = _runToken;
        _ = Task.Run(async () =>
        {
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromSeconds(25));
                var started = System.Diagnostics.Stopwatch.StartNew();
                var result = await LanScanner.ScanAsync(scanId, timeout.Token).ConfigureAwait(false);
                _log.LogInformation("LAN skaneri: {Subnet}, {Count} qurilma, {Ms} ms", result.Subnet, result.Devices.Count, started.ElapsedMilliseconds);
                if (client.Connected) await client.EmitAsync(AgentToServer.LanScanResult, result).ConfigureAwait(false);
            }
            catch (Exception e)
            {
                _log.LogWarning("LAN skaneri bajarilmadi: {Message}", e.Message);
            }
            finally
            {
                Interlocked.Exchange(ref _scanning, 0);
            }
        });
    }

    private SocketIOClient.SocketIO CreateClient(TaskCompletionSource<string> disconnected, TaskCompletionSource ready)
    {
        var client = new SocketIOClient.SocketIO(
            new Uri(_serverUrl + AgentProtocol.Namespace),
            new SocketIOOptions
            {
                Auth = new Dictionary<string, string> { ["agentKey"] = _agentKey },
                Transport = TransportProtocol.WebSocket,
                Reconnection = false, // qayta ulanishni RunAsync boshqaradi
                ConnectionTimeout = TimeSpan.FromSeconds(15),
            });
        client.Serializer = new SystemTextJsonSerializer(ProtocolJson.Options);

        client.OnDisconnected += (_, reason) => disconnected.TrySetResult(reason);
        client.OnError += (_, error) => _log.LogWarning("Socket xatosi: {Error}", error);

        Handle<AgentReadyPayload>(client, ServerToAgent.Ready, p =>
        {
            ready.TrySetResult();
            _log.LogInformation("PC #{Number} ({Club}), holat {Status}", p.Number, p.ClubName, p.Status);
            _core.OnReady(p);
            _ = FetchCatalogAsync(client);
            _ = Task.Run(() => SendInfoAsync(client));
        });
        Handle<LanScanRequestPayload>(client, ServerToAgent.PcLanScan, p => StartLanScan(client, p.ScanId));
        client.On(ServerToAgent.CatalogUpdated, _ => FetchCatalogAsync(client));
        Handle<OrderView>(client, ServerToAgent.OrderUpdated, _core.OnOrderUpdated);
        Handle<AgentConfigPayload>(client, ServerToAgent.Config, _core.OnConfig);
        Handle<QrTokenPayload>(client, ServerToAgent.QrToken, _core.OnQrToken);
        Handle<SessionStartPayload>(client, ServerToAgent.SessionStart, _core.OnSessionStart);
        Handle<SessionTickPayload>(client, ServerToAgent.SessionTick, _core.OnSessionTick);
        Handle<SessionWarningPayload>(client, ServerToAgent.SessionWarning, _core.OnSessionWarning);
        Handle<SessionEndPayload>(client, ServerToAgent.SessionEnd, _core.OnSessionEnd);
        Handle<PcLockPayload>(client, ServerToAgent.PcLock, _core.OnPcLock);
        client.On(ServerToAgent.PcUnlock, _ => _core.OnPcUnlock());
        client.On(ServerToAgent.PcReboot, _ => _core.OnPcReboot());
        client.On(ServerToAgent.PcShutdown, _ => _core.OnPcShutdown());
        Handle<PcWakePayload>(client, ServerToAgent.PcWake, _core.OnPcWake);
        Handle<ChatMessageView>(client, ServerToAgent.ChatMessage, _core.OnChatMessage);
        Handle<PcKillProcessPayload>(client, ServerToAgent.PcKillProcess, _core.OnPcKillProcess);
        Handle<PcScreenshotPayload>(client, ServerToAgent.PcScreenshot, _core.OnPcScreenshot);
        Handle<PcScanGamesPayload>(client, ServerToAgent.PcScanGames, p => StartGameScan(client, p.RequestId));
        Handle<PcBrowseFilesPayload>(client, ServerToAgent.PcBrowseFiles, p => StartFileBrowse(client, p.RequestId, p.Path));
        Handle<CameraProbeRequestPayload>(client, ServerToAgent.CameraProbe, p => StartCameraProbe(client, p));
        Handle<CameraDiscoverRequestPayload>(client, ServerToAgent.CameraDiscover, p => StartCameraDiscover(client, p.RequestId));
        Handle<CameraStreamPayload>(client, ServerToAgent.CameraStream, _cameras.Start);
        Handle<CameraStreamStopPayload>(client, ServerToAgent.CameraStreamStop, p => _cameras.Stop(p.CameraId));
        Handle<PcAgentUpdatePayload>(client, ServerToAgent.PcAgentUpdate, p => UpdateRequested?.Invoke(p));
        Handle<PcScreenStreamPayload>(client, ServerToAgent.PcScreenStream, p => ScreenStreamRequested?.Invoke(p));
        client.On(ServerToAgent.PcScreenStop, _ => ScreenStopRequested?.Invoke());
        Handle<PcInputPayload>(client, ServerToAgent.PcInput, p => InputRequested?.Invoke(p));
        return client;
    }

    private async Task SendCameraStatusAsync(CameraStatusPayload status)
    {
        var client = _client;
        if (client is { Connected: true }) await client.EmitAsync(AgentToServer.CameraStatus, status).ConfigureAwait(false);
    }

    /// <summary>`camera.probe`: kameraga ulanib ko'rish (yo'llar ketma-ket, ~25 s gacha)</summary>
    private void StartCameraProbe(SocketIOClient.SocketIO client, CameraProbeRequestPayload p)
    {
        var ct = _runToken;
        _ = Task.Run(async () =>
        {
            CameraProbeResultPayload result;
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromSeconds(25));
                var r = await RtspProbe.ProbePathsAsync(p.Host, p.Port, p.Paths, p.Username, p.Password, timeout.Token)
                    .ConfigureAwait(false);
                _log.LogInformation("Kamera tekshiruvi {Host}:{Port}: {Result}", p.Host, p.Port, r.Ok ? "OK " + r.Codec + " " + r.Path : r.Error);
                result = new CameraProbeResultPayload(p.RequestId, r.Ok, r.Path, r.Codec, r.Error, r.Message);
            }
            catch (OperationCanceledException)
            {
                result = new CameraProbeResultPayload(p.RequestId, false, Error: CameraError.Timeout, Message: "Tekshiruv vaqti tugadi");
            }
            catch (Exception e)
            {
                _log.LogWarning("Kamera tekshiruvi bajarilmadi: {Message}", e.Message);
                result = new CameraProbeResultPayload(p.RequestId, false, Error: CameraError.Error, Message: e.Message);
            }
            try
            {
                if (client.Connected) await client.EmitAsync(AgentToServer.CameraProbeResult, result).ConfigureAwait(false);
            }
            catch (Exception e)
            {
                _log.LogDebug("Kamera tekshiruvi javobi yuborilmadi: {Message}", e.Message);
            }
        });
    }

    /// <summary>`camera.discover`: ONVIF + RTSP port skaneri</summary>
    private void StartCameraDiscover(SocketIOClient.SocketIO client, string requestId)
    {
        if (Interlocked.Exchange(ref _discovering, 1) == 1) return;
        var ct = _runToken;
        _ = Task.Run(async () =>
        {
            CameraDiscoverResultPayload result;
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromSeconds(8));
                var devices = await CameraDiscovery.DiscoverAsync(timeout.Token).ConfigureAwait(false);
                _log.LogInformation("Kamera qidiruvi: {Count} qurilma", devices.Count);
                result = new CameraDiscoverResultPayload(requestId, devices);
            }
            catch (Exception e)
            {
                _log.LogWarning("Kamera qidiruvi bajarilmadi: {Message}", e.Message);
                result = new CameraDiscoverResultPayload(requestId, [], e.Message);
            }
            finally
            {
                Interlocked.Exchange(ref _discovering, 0);
            }
            try
            {
                if (client.Connected) await client.EmitAsync(AgentToServer.CameraDiscoverResult, result).ConfigureAwait(false);
            }
            catch (Exception e)
            {
                _log.LogDebug("Kamera qidiruvi javobi yuborilmadi: {Message}", e.Message);
            }
        });
    }

    /// <summary>`pc.scanGames`: o'rnatilgan o'yinlarni fon oqimida topib, `agent.gamesScanResult` bilan qaytaradi</summary>
    private void StartGameScan(SocketIOClient.SocketIO client, string requestId)
    {
        if (Interlocked.Exchange(ref _gameScanning, 1) == 1)
        {
            _log.LogInformation("O'yin skaneri allaqachon ishlayapti — {RequestId} o'tkazib yuborildi", requestId);
            return;
        }
        _ = Task.Run(async () =>
        {
            try
            {
                IReadOnlyList<ScannedGame> games;
                string? error = null;
                if (_gameScanner is null)
                {
                    games = Array.Empty<ScannedGame>();
                    error = "Bu agentda o'yin skaneri mavjud emas";
                }
                else
                {
                    var started = System.Diagnostics.Stopwatch.StartNew();
                    games = _gameScanner();
                    _log.LogInformation("O'yin skaneri: {Count} o'yin, {Ms} ms", games.Count, started.ElapsedMilliseconds);
                }
                if (client.Connected)
                {
                    await client.EmitAsync(AgentToServer.GamesScanResult, new GamesScanResultPayload(requestId, games, error)).ConfigureAwait(false);
                }
            }
            catch (Exception e)
            {
                _log.LogWarning("O'yin skaneri bajarilmadi: {Message}", e.Message);
                try
                {
                    if (client.Connected)
                        await client.EmitAsync(AgentToServer.GamesScanResult, new GamesScanResultPayload(requestId, Array.Empty<ScannedGame>(), e.Message)).ConfigureAwait(false);
                }
                catch { /* aloqa uzilgan */ }
            }
            finally
            {
                Interlocked.Exchange(ref _gameScanning, 0);
            }
        });
    }

    private void StartFileBrowse(SocketIOClient.SocketIO client, string requestId, string? path)
    {
        _ = Task.Run(async () =>
        {
            PcFileListPayload result;
            try
            {
                result = GameFileBrowser.Browse(requestId, path);
            }
            catch (Exception e)
            {
                _log.LogWarning("Fayllar ro'yxati olinmadi: {Message}", e.Message);
                result = new PcFileListPayload(requestId, path, null, [], [], e.Message);
            }
            try
            {
                if (client.Connected)
                    await client.EmitAsync(AgentToServer.FileList, result).ConfigureAwait(false);
            }
            catch (Exception e)
            {
                _log.LogDebug("agent.fileList yuborilmadi: {Message}", e.Message);
            }
        });
    }

    private void Handle<T>(SocketIOClient.SocketIO client, string ev, Action<T> handler)
    {
        client.On(ev, res =>
        {
            try
            {
                var payload = res.GetValue<T>(0);
                if (payload is null) throw new InvalidDataException("bo'sh payload");
                handler(payload);
            }
            catch (Exception e)
            {
                // Noto'g'ri xabar agentni yiqitmasligi kerak — e'tiborsiz qoldiriladi
                _log.LogError(e, "{Event} hodisasini o'qib bo'lmadi", ev);
            }
        });
    }

    private async Task HeartbeatLoopAsync(
        SocketIOClient.SocketIO client, PeriodicTimer timer, TaskCompletionSource<string> disconnected, CancellationToken ct)
    {
        var lastAck = System.Diagnostics.Stopwatch.GetTimestamp();
        try
        {
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false) && client.Connected)
            {
                var silence = System.Diagnostics.Stopwatch.GetElapsedTime(Interlocked.Read(ref lastAck));
                if (silence > SilenceTimeout)
                {
                    disconnected.TrySetResult($"server {(int)silence.TotalSeconds} s javob bermadi");
                    return;
                }
                var sent = System.Diagnostics.Stopwatch.StartNew();
                // Kutilmaydi: o'lik aloqada yozish ham osilib qolishi mumkin, nazorat esa ishlab turishi kerak
                _ = EmitHeartbeatAsync(client,
                    res =>
                    {
                        Interlocked.Exchange(ref lastAck, System.Diagnostics.Stopwatch.GetTimestamp());
                        _pingMs = (int)sent.ElapsedMilliseconds;
                        if (res.GetValue<AckPayload>(0)?.ServerTime is { } t) _core.OnServerTime(t);
                    });
            }
            // Kutubxona uzilishni bilgan, lekin OnDisconnected kelmagan bo'lsa ham tsikl davom etsin
            disconnected.TrySetResult("aloqa yopilgan");
        }
        catch (OperationCanceledException)
        {
            // to'xtatildi
        }
    }

    private async Task EmitHeartbeatAsync(SocketIOClient.SocketIO client, Action<SocketIOResponse> ack)
    {
        try
        {
            await client.EmitAsync(AgentToServer.Heartbeat, ack, new { }).ConfigureAwait(false);
        }
        catch (Exception e)
        {
            _log.LogWarning("Heartbeat yuborilmadi: {Message}", e.Message);
        }
    }

    /// <summary>Kompyuter holati: ulangandan 5 s keyin va har <see cref="HealthInterval"/>da.</summary>
    private async Task HealthLoopAsync(SocketIOClient.SocketIO client, CancellationToken ct)
    {
        if (_health is null) return;
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(5), ct).ConfigureAwait(false);
            using var timer = new PeriodicTimer(HealthInterval);
            do
            {
                if (!client.Connected) break;
                AgentHealthPayload payload;
                try
                {
                    payload = _health(_pingMs);
                }
                catch (Exception e)
                {
                    _log.LogWarning("Holat yig'ilmadi: {Message}", e.Message);
                    continue;
                }
                await client.EmitAsync(AgentToServer.Health, payload).ConfigureAwait(false);
            }
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false));
        }
        catch (OperationCanceledException)
        {
            // to'xtatildi
        }
        catch (Exception e)
        {
            _log.LogWarning("Holat yuborilmadi: {Message}", e.Message);
        }
    }
}
