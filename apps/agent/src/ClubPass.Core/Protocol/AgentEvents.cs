namespace ClubPass.Core.Protocol;

/// <summary>
/// WebSocket hodisa nomlari. Manba — packages/shared/src/ws-events.ts; bu yerdagi qiymatlar u bilan
/// bir xil bo'lishi shart (ProtocolParityTests tekshiradi).
/// </summary>
public static class ServerToAgent
{
    public const string Ready = "agent.ready";
    public const string Config = "agent.config";
    public const string QrToken = "qr.token";
    public const string SessionStart = "session.start";
    public const string SessionTick = "session.tick";
    public const string SessionWarning = "session.warning";
    public const string SessionEnd = "session.end";
    public const string PcLock = "pc.lock";
    public const string PcUnlock = "pc.unlock";
    public const string PcReboot = "pc.reboot";
    public const string PcShutdown = "pc.shutdown";
    public const string PcWake = "pc.wake";
    public const string CatalogUpdated = "catalog.updated";
    public const string OrderUpdated = "order.updated";

    /// <summary>Mahalliy tarmoqni skanerlash — javob `agent.lanScanResult`</summary>
    public const string PcLanScan = "pc.lanScan";

    /// <summary>Xodim javobi { id, sender, body, isCall, createdAt } — ekranda ko'rsatiladi</summary>
    public const string ChatMessage = "chat.message";

    /// <summary>Foydalanuvchi sessiyasidagi jarayonni yopish <see cref="PcKillProcessPayload"/></summary>
    public const string PcKillProcess = "pc.killProcess";

    /// <summary>Ekran rasmi so'rovi <see cref="PcScreenshotPayload"/> — javob `agent.screenshot`</summary>
    public const string PcScreenshot = "pc.screenshot";

    /// <summary>O'rnatilgan o'yinlarni skanerlash <see cref="PcScanGamesPayload"/> — javob `agent.gamesScanResult`</summary>
    public const string PcScanGames = "pc.scanGames";

    public const string PcBrowseFiles = "pc.browseFiles";

    /// <summary>Kameraga ulanib ko'rish <see cref="CameraProbeRequestPayload"/> — javob `agent.cameraProbeResult`</summary>
    public const string CameraProbe = "camera.probe";

    /// <summary>Tarmoqdagi kameralarni qidirish — javob `agent.cameraDiscoverResult`</summary>
    public const string CameraDiscover = "camera.discover";

    /// <summary>Kamera oqimini media serverga uzatish / ijarani uzaytirish <see cref="CameraStreamPayload"/></summary>
    public const string CameraStream = "camera.stream";

    /// <summary>Kamera oqimini to'xtatish</summary>
    public const string CameraStreamStop = "camera.streamStop";

    /// <summary>Agentni yangilash <see cref="PcAgentUpdatePayload"/> — holat `agent.updateStatus` bilan</summary>
    public const string PcAgentUpdate = "pc.agentUpdate";

    /// <summary>Ekranni media serverga uzatish / ijarani uzaytirish <see cref="PcScreenStreamPayload"/></summary>
    public const string PcScreenStream = "pc.screenStream";

    /// <summary>Ekran oqimini to'xtatish</summary>
    public const string PcScreenStop = "pc.screenStop";

    /// <summary>Sichqoncha/klaviatura <see cref="PcInputPayload"/> (faqat boshqaruv ruxsati bilan)</summary>
    public const string PcInput = "pc.input";
}

public static class AgentToServer
{
    public const string Hello = "agent.hello";
    public const string Heartbeat = "agent.heartbeat";
    public const string Health = "agent.health";
    public const string SessionEndRequest = "session.endRequest";
    public const string CatalogGet = "catalog.get";
    public const string OrderCreate = "order.create";

    /// <summary>Kompyuter ma'lumoti (<see cref="DeviceInfo"/>) — har ulanishda `agent.ready`dan keyin</summary>
    public const string Info = "agent.info";

    /// <summary>LAN skaneri natijasi (<see cref="LanScanResultPayload"/>)</summary>
    public const string LanScanResult = "agent.lanScanResult";

    /// <summary>Qulf ekranida kassir bergan 6 xonali kod: { code } → ack { ok, error? }</summary>
    public const string CodeLogin = "session.codeLogin";

    /// <summary>Xodimga xabar { body?, isCall? } → ack { ok, messages }</summary>
    public const string ChatSend = "chat.send";

    /// <summary>Suhbat tarixi → ack { ok, messages }</summary>
    public const string ChatHistory = "chat.history";

    /// <summary>Har daqiqada: ishlayotgan dasturlar <see cref="AppUsagePayload"/> (statistika, admin ro'yxati)</summary>
    public const string AppUsage = "agent.appUsage";

    /// <summary>Ekran rasmi <see cref="AgentScreenshotPayload"/> — `pc.screenshot` javobi</summary>
    public const string Screenshot = "agent.screenshot";

    /// <summary>O'rnatilgan o'yinlar ro'yxati <see cref="GamesScanResultPayload"/> — `pc.scanGames` javobi</summary>
    public const string GamesScanResult = "agent.gamesScanResult";

    public const string FileList = "agent.fileList";

    /// <summary>Kamera tekshiruvi natijasi <see cref="CameraProbeResultPayload"/></summary>
    public const string CameraProbeResult = "agent.cameraProbeResult";

    /// <summary>Topilgan kameralar <see cref="CameraDiscoverResultPayload"/></summary>
    public const string CameraDiscoverResult = "agent.cameraDiscoverResult";

    /// <summary>Kamera oqimi holati <see cref="CameraStatusPayload"/></summary>
    public const string CameraStatus = "agent.cameraStatus";

    /// <summary>Yangilanish holati <see cref="AgentUpdateStatusPayload"/> — `pc.agentUpdate` javobi</summary>
    public const string UpdateStatus = "agent.updateStatus";

    /// <summary>Ekran oqimi holati <see cref="AgentScreenStatusPayload"/></summary>
    public const string ScreenStatus = "agent.screenStatus";
}

public static class AgentProtocol
{
    /// <summary>Socket.IO namespace (WsNamespace.Agent)</summary>
    public const string Namespace = "/agent";

    /// <summary>AGENT_HEARTBEAT_SEC</summary>
    public const int HeartbeatSec = 15;
}

/// <summary>PcStatusValues</summary>
public static class PcStatus
{
    public const string Offline = "OFFLINE";
    public const string Idle = "IDLE";
    public const string InUse = "IN_USE";
    public const string Maintenance = "MAINTENANCE";
}
