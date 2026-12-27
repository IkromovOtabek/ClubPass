using System.Text.Json;
using System.Text.Json.Serialization;

namespace ClubPass.Core.Protocol;

// Payload'lar packages/shared/src/ws-events.ts'dagi zod sxemalariga mos (camelCase JSON).
// Pul — tiyin, raqamli satr ko'rinishida keladi.

public sealed record AgentPin(string Salt, int Iterations, string Hash);

/// <summary>Background: tayyor fon kaliti (neon, aurora…), `asset:&lt;uuid&gt;` (yuklangan rasm) yoki https havola; null — standart</summary>
/// <summary>BlockedApps — taqiqlangan dasturlar (normallashgan nom); null — o'zgarmagan (oldingisi qoladi)</summary>
/// <summary>PcSecurity — xavfsizlik siyosati; null — o'zgarmagan (oldingisi qoladi)</summary>
/// <summary>Theme — ekran shabloni (`PC_THEMES`); null — neon</summary>
/// <summary>ThemeOptions — tema moslamalari (xom JSON, `PcThemeOptions.From`); null — tema o'z holicha</summary>
/// <summary>Offline — internetsiz klub: QR o'rniga kod kiritish; faqat `agent.ready`da keladi</summary>
public sealed record AgentConfigPayload(
    AgentPin? AdminPin,
    string? Background = null,
    IReadOnlyList<string>? BlockedApps = null,
    PcSecurityPolicy? PcSecurity = null,
    string? Theme = null,
    JsonElement? ThemeOptions = null,
    bool? Offline = null);

/// <summary>
/// Klub kompyuterlari xavfsizlik siyosati (`pcSecuritySchema` — packages/shared/src/pc-security.ts).
/// Texnik rejimda hammasi vaqtincha o'chadi.
/// </summary>
public sealed record PcSecurityPolicy(
    bool BlockSystemTools,
    bool RestrictShell,
    bool HideDrives,
    bool BlockUsbStorage,
    bool AppAllowlist,
    bool LockAdminAccounts,
    IReadOnlyList<string> AllowedApps)
{
    /// <summary>Server javobi kelmaguncha (birinchi ishga tushish) — serverdagi standart bilan bir xil</summary>
    public static readonly PcSecurityPolicy Default = new(
        BlockSystemTools: true,
        RestrictShell: true,
        HideDrives: true,
        BlockUsbStorage: false,
        AppAllowlist: false,
        LockAdminAccounts: false,
        AllowedApps: []);

    /// <summary>Hech qanday cheklov yo'q (texnik rejim)</summary>
    public static readonly PcSecurityPolicy Off = new(false, false, false, false, false, false, []);

    public bool Equivalent(PcSecurityPolicy other) =>
        other is not null
        && BlockSystemTools == other.BlockSystemTools
        && RestrictShell == other.RestrictShell
        && HideDrives == other.HideDrives
        && BlockUsbStorage == other.BlockUsbStorage
        && AppAllowlist == other.AppAllowlist
        && LockAdminAccounts == other.LockAdminAccounts
        && AllowedApps.SequenceEqual(other.AllowedApps);
}

public sealed record AgentReadyPayload(
    string PcId,
    int Number,
    string ClubName,
    string ZoneName,
    string Status,
    AgentConfigPayload Config);

public sealed record QrTokenPayload(string Token, string Url, DateTimeOffset ExpiresAt);

public static class PayMode
{
    /// <summary>QR orqali — hamyondan daqiqalik</summary>
    public const string Wallet = "WALLET";

    /// <summary>Admin ochgan — naqd (summa kassaga)</summary>
    public const string Cash = "CASH";
}

public sealed record SessionStartPayload(
    string SessionId,
    DateTimeOffset StartedAt,
    DateTimeOffset PaidUntil,
    string Balance,
    string PricePerMinute,
    string PayMode,
    string TotalCharged,
    int? PrepaidMinutes,
    string Signature,
    DateTimeOffset ServerTime,
    string? PrepaidAmount = null);

/// <summary>PricePerMinute — tarif sessiya o'rtasida almashsa yangi narx</summary>
public sealed record SessionTickPayload(
    string SessionId,
    DateTimeOffset PaidUntil,
    string Balance,
    string TotalCharged,
    string Signature,
    DateTimeOffset ServerTime,
    string? PricePerMinute = null);

/// <summary>Group — launcher guruhi (Shooter, MOBA…); null — "Boshqa"</summary>
public sealed record CatalogGame(string Id, string Name, string ExePath, string? Args, string? IconUrl, string? Group = null);

public sealed record CatalogMenuItem(string Id, string Name, string Price, string? PhotoUrl);

public sealed record CatalogMenuCategory(string Id, string Name, IReadOnlyList<CatalogMenuItem> Items);

/// <summary>Klub yangiligi (qulf ekranida karta); ImageUrl — faqat https</summary>
public sealed record CatalogNews(string Id, string Title, string Body, string? ImageUrl);

/// <summary>
/// Ekran banneri (karusel slaydi): Kind "GAME" — GameId katalogdagi o'yin («O'ynash» uni ochadi),
/// "PROMO" — yangilik/reklama. Title va ImageUrl'ni server to'ldiradi (o'yin nomi/muqovasi);
/// ImageUrl — https yoki asset:&lt;id&gt;; ButtonText null — GAME'da «O'ynash», PROMO'da tugmasiz.
/// VideoUrl — asset:&lt;id&gt; MP4: bor bo'lsa slayd foni video (ovozsiz, takrorlanadi), matn ustida.
/// </summary>
public sealed record CatalogBanner(
    string Id,
    string Kind,
    string? GameId,
    string Title,
    string? Body,
    string? ButtonText,
    string? ImageUrl,
    bool OnLauncher,
    bool OnLock,
    string? VideoUrl = null)
{
    public bool IsGame => Kind == "GAME";
}

/// <summary>
/// Launcher o'yinlari, bar menyusi, klub yangiliklari va ekran bannerlari (`catalog.get` ack);
/// News — 5 tagacha, Banners — 10 tagacha, eski serverda null bo'lishi mumkin
/// </summary>
public sealed record CatalogPayload(
    IReadOnlyList<CatalogGame> Games,
    IReadOnlyList<CatalogMenuCategory> Menu,
    IReadOnlyList<CatalogNews>? News = null,
    IReadOnlyList<CatalogBanner>? Banners = null,
    int? BannerIntervalSec = null)
{
    /// <summary>Slayd almashish oralig'i (3–60 s; berilmasa 8)</summary>
    public TimeSpan BannerInterval => TimeSpan.FromSeconds(Math.Clamp(BannerIntervalSec ?? 8, 3, 60));

    /// <summary>O'yinlar oynasi bannerlari: GAME — o'yin katalogda bo'lsa</summary>
    public IReadOnlyList<CatalogBanner> LauncherBanners =>
        (Banners ?? []).Where(b => b.OnLauncher && (!b.IsGame || Games.Any(g => g.Id == b.GameId))).ToList();

    /// <summary>Qulf ekrani bannerlari</summary>
    public IReadOnlyList<CatalogBanner> LockBanners => (Banners ?? []).Where(b => b.OnLock).ToList();

    public static readonly CatalogPayload Empty = new([], []);
}

public sealed record CatalogAck(bool Ok, CatalogPayload? Catalog);

public sealed record OrderLine(string Name, string Price, int Qty);

public sealed record OrderView(
    string Id,
    string PcId,
    int PcNumber,
    string? SessionId,
    string Status,
    string PayMethod,
    string Total,
    bool Paid,
    string? Note,
    string? CancelReason,
    IReadOnlyList<OrderLine> Items,
    DateTimeOffset CreatedAt,
    // Xodim (admin panel) yozgan; eski server yubormasa — false
    bool ByStaff = false);

public sealed record OrderItemInput(string MenuItemId, int Qty);

public sealed record OrderCreatePayload(string SessionId, string PayMethod, IReadOnlyList<OrderItemInput> Items, string? Note);

public sealed record OrderAck(bool Ok, OrderView? Order, string? Error, int? Status);

/// <summary>`session.codeLogin`: kassir bergan 6 xonali kod</summary>
public sealed record CodeLoginPayload(string Code);

/// <summary>`session.codeLogin` ack; Status — HTTP kodi (429 — juda ko'p urinish)</summary>
public sealed record CodeLoginAck(bool Ok, string? Error, int? Status);

/// <summary>Chat xabari yuboruvchisi (ChatSenderValues)</summary>
public static class ChatSender
{
    public const string Customer = "CUSTOMER";
    public const string Staff = "STAFF";
}

/// <summary>Suhbat xabari (chatMessageViewSchema)</summary>
public sealed record ChatMessageView(string Id, string Sender, string Body, bool IsCall, DateTimeOffset CreatedAt);

/// <summary>`chat.send`: matn yoki "administratorni chaqirish". Server null qabul qilmaydi — bo'sh matn yuborilmaydi.</summary>
public sealed record ChatSendPayload(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Body,
    bool IsCall);

/// <summary>`chat.send` / `chat.history` ack</summary>
public sealed record ChatAck(bool Ok, IReadOnlyList<ChatMessageView>? Messages, string? Error, int? Status);

public sealed record SessionWarningPayload(string SessionId, int MinutesLeft, string Balance);

public sealed record SessionEndPayload(string SessionId, string Reason);

public sealed record PcLockPayload(bool Maintenance, bool? Paused = null);

public sealed record AgentHelloPayload(string Version, string? Hostname);

/// <summary>`pc.wake`: shu tarmoqdagi boshqa PC'ga Wake-on-LAN paketi yuborish</summary>
public sealed record PcWakePayload(string TargetPcId, string Mac);

/// <summary>Exe — normallashgan nom (yo'lsiz, `.exe`siz, kichik harf)</summary>
public sealed record PcKillProcessPayload(string Exe);

/// <summary>Foydalanuvchi sessiyasidagi dasturlar (tizim jarayonlarisiz), normallashgan nomlar</summary>
public sealed record AppUsagePayload(IReadOnlyList<string> Apps);

public sealed record PcScreenshotPayload(string RequestId);

/// <summary>O'rnatilgan o'yinlarni skanerlash so'rovi</summary>
public sealed record PcScanGamesPayload(string RequestId);

/// <summary>Skaner topgan bitta o'yin: nom, to'liq .exe yo'li, manba (Steam/Epic/Riot)</summary>
/// <param name="Args">Yorliqdagi ishga tushirish parametrlari (masalan "-game cstrike"), bo'lmasa null</param>
public sealed record ScannedGame(string Name, string ExePath, string? Source, string? Args = null);

/// <summary>Agentni yangilash: arxiv `GET app/agent/download`dan, Sha256 — kichik harfli hex</summary>
public sealed record PcAgentUpdatePayload(string Version, string Sha256);

/// <summary>Yangilanish bosqichi (<see cref="AgentUpdateState"/>)</summary>
public sealed record AgentUpdateStatusPayload(string Version, string State, string? Error = null);

public static class AgentUpdateState
{
    public const string Waiting = "WAITING";
    public const string Downloading = "DOWNLOADING";
    public const string Installing = "INSTALLING";
    public const string Failed = "FAILED";
}

/// <summary>O'rnatilgan o'yinlar ro'yxati (`pc.scanGames` javobi)</summary>
public sealed record GamesScanResultPayload(string RequestId, IReadOnlyList<ScannedGame> Games, string? Error = null);

/// <summary>`pc.browseFiles`: kompyuter diskidagi o'yin fayllarini ko'rish so'rovi</summary>
public sealed record PcBrowseFilesPayload(string RequestId, string? Path = null);

/// <summary>Fayl yoki papka yozuvi</summary>
public sealed record PcFileEntry(string Name, string Path, string Kind, long? Size = null);

/// <summary>O'yin fayllarini tanlash ro'yxati (`pc.browseFiles` javobi)</summary>
public sealed record PcFileListPayload(
    string RequestId,
    string? Path,
    string? Parent,
    IReadOnlyList<PcFileEntry> Roots,
    IReadOnlyList<PcFileEntry> Entries,
    string? Error = null);

/// <summary>Image — JPEG base64 (prefikssiz); olinmasa Error</summary>
public sealed record AgentScreenshotPayload(
    string RequestId,
    string? Image = null,
    int? Width = null,
    int? Height = null,
    string? Error = null,
    string? Method = null,
    string? Note = null);

/// <summary>`agent.screenshot.method` qiymatlari (shared `SCREENSHOT_METHODS`)</summary>
public static class ScreenshotMethod
{
    /// <summary>DXGI Desktop Duplication — ekranga chiqqan to'liq kadr</summary>
    public const string Gpu = "gpu";

    /// <summary>GDI BitBlt — to'liq ekranli o'yinda HUD'siz/eski kadr bo'lishi mumkin</summary>
    public const string Gdi = "gdi";
}

/// <summary>
/// `agent.health` (har daqiqada). Server sxemasida maydonlar ixtiyoriy, null qabul qilinmaydi —
/// noma'lum qiymat yuborilmaydi.
/// </summary>
public sealed record AgentHealthPayload(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? MacAddress,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? CpuTempC,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? DiskFreePct,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? RamUsedPct,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Mouse,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Keyboard,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PingMs,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? AdminSession = null);

public sealed record SessionEndRequestPayload(string SessionId);

/// <summary>Server ack javobi (heartbeat'da serverTime ham keladi)</summary>
public sealed record AckPayload(bool Ok, DateTimeOffset? ServerTime);

/// <summary>`POST /agent/pair` javobi</summary>
public sealed record PairResult(string PcId, int PcNumber, string ClubName, string AgentKey);

public static class ProtocolJson
{
    /// <summary>camelCase, katta-kichik harfga befarq</summary>
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
}

/// <summary>Sessiya tugash sabablari (SessionEndReason)</summary>
public static class EndReason
{
    public const string UserRequest = "USER_REQUEST";
    public const string AgentRequest = "AGENT_REQUEST";
    public const string NoBalance = "NO_BALANCE";
    public const string AgentOffline = "AGENT_OFFLINE";
    public const string Admin = "ADMIN";
    public const string PrepaidOver = "PREPAID_OVER";

    /// <summary>Lokal: aloqa yo'q va to'langan vaqt tugadi</summary>
    public const string PaidTimeOver = "PAID_TIME_OVER";
}
