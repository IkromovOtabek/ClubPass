using System.Text;
using System.Text.Json;
using ClubPass.Core.State;

namespace ClubPass.Core.Ipc;

/// <summary>
/// Service ↔ Shell aloqasi: named pipe ustida bir qatorli JSON xabarlar.
/// Service — server bilan aloqa va qaror; Shell — faqat ko'rsatadi va tugma bosilishini yuboradi.
/// </summary>
public static class ShellIpc
{
    public const string PipeName = "ClubPass.Shell";

    /// <summary>
    /// Bitta xabar uchun chegara (tasodifiy/yomon niyatli katta ma'lumotdan himoya). Katalog (menyu,
    /// yangiliklar) va suhbat tarixi (50 × 1000 belgigacha) sig'ishi kerak.
    /// </summary>
    public const int MaxLineLength = 256 * 1024;

    /// <summary>Ekran rasmi base64 chegarasi (IPC qatori va JSON o'rami uchun joy qoladi)</summary>
    public const int MaxScreenshotBase64 = 240 * 1024;
}

/// <summary>Service → Shell</summary>
public static class ServiceMessage
{
    /// <summary>data: <see cref="ShellView"/></summary>
    public const string View = "view";

    /// <summary>data: <see cref="PinResultData"/></summary>
    public const string PinResult = "pinResult";

    /// <summary>data: <see cref="EndResultData"/></summary>
    public const string EndResult = "endResult";

    /// <summary>data: <see cref="Protocol.CatalogPayload"/> (launcher o'yinlari, menyu)</summary>
    public const string Catalog = "catalog";

    /// <summary>data: <see cref="OrderResultData"/></summary>
    public const string OrderResult = "orderResult";

    /// <summary>data: <see cref="ChatView"/> (suhbat va o'qilmaganlar)</summary>
    public const string Chat = "chat";

    /// <summary>data: <see cref="CodeLoginResultData"/></summary>
    public const string CodeLoginResult = "codeLoginResult";

    /// <summary>data: <see cref="ChatResultData"/> (xabar/chaqiruv yuborildimi)</summary>
    public const string ChatResult = "chatResult";

    /// <summary>Ekran rasmini olish (<see cref="ScreenshotRequestData"/>) — javob <see cref="ShellMessage.ScreenshotResult"/></summary>
    public const string Screenshot = "screenshot";

    /// <summary>Ekranni media serverga uzatish (<see cref="Protocol.PcScreenStreamPayload"/>) — holat <see cref="ShellMessage.ScreenStatus"/></summary>
    public const string ScreenStream = "screenStream";

    public const string ScreenStop = "screenStop";

    /// <summary>Masofadan boshqarish (<see cref="Protocol.PcInputPayload"/>) — Shell faqat boshqaruv ijarasi bo'lsa bajaradi</summary>
    public const string Input = "input";
}

/// <summary>Shell → Service</summary>
public static class ShellMessage
{
    /// <summary>Mijoz "Tugatish" tugmasini bosdi</summary>
    public const string EndSession = "endSession";

    /// <summary>data: <see cref="TechModeEnterData"/></summary>
    public const string TechModeEnter = "techModeEnter";

    public const string TechModeExit = "techModeExit";

    /// <summary>data: <see cref="OrderRequestData"/></summary>
    public const string OrderCreate = "orderCreate";

    /// <summary>data: <see cref="CodeLoginData"/> — qulf ekranida kassir bergan kod</summary>
    public const string CodeLogin = "codeLogin";

    /// <summary>Suhbat tabi ochildi: tarix yuklanadi, o'qilmaganlar nolga</summary>
    public const string ChatOpen = "chatOpen";

    public const string ChatClose = "chatClose";

    /// <summary>data: <see cref="ChatSendData"/></summary>
    public const string ChatSend = "chatSend";

    /// <summary><see cref="ScreenshotResultData"/></summary>
    public const string ScreenshotResult = "screenshotResult";

    /// <summary><see cref="Protocol.AgentScreenStatusPayload"/></summary>
    public const string ScreenStatus = "screenStatus";

    /// <summary>
    /// Mijoz NVIDIA/AMD tugmasini bosdi: xizmat «Boshqaruv paneli taqiqi» (NoControlPanel) siyosatini
    /// bir necha soniyaga oladi — NVIDIA Control Panel shu siyosatda ochilmaydi. Keyin o'zi qaytaradi.
    /// </summary>
    public const string GpuPanelOpen = "gpuPanelOpen";
}

public sealed record IpcEnvelope(string Type, JsonElement? Data);

public sealed record PinResultData(bool Ok, string Result);

public sealed record EndResultData(bool Ok);

public sealed record TechModeEnterData(string Pin);

/// <summary>Shell'dan buyurtma: sessionId'ni xizmat o'zi qo'yadi</summary>
public sealed record OrderRequestData(string PayMethod, IReadOnlyList<Protocol.OrderItemInput> Items, string? Note);

public sealed record OrderResultData(bool Ok, string? Error);

public sealed record CodeLoginData(string Code);

/// <summary>Error — <see cref="CodeLoginOutcome.Rejected"/>da server matni</summary>
public sealed record CodeLoginResultData(CodeLoginOutcome Outcome, string? Error);

/// <summary>Body — matn (chaqiruvda bo'sh bo'lishi mumkin)</summary>
public sealed record ChatSendData(string? Body, bool IsCall);

/// <summary>Error — server matni; Status 429 — juda ko'p xabar; Error va Status null — aloqa yo'q</summary>
public sealed record ChatResultData(bool Ok, bool IsCall, string? Error, int? Status);

public sealed record ScreenshotRequestData(string RequestId);

/// <summary>Image — JPEG base64; IPC qatori 256 KB dan oshmasligi uchun ≤ <see cref="ShellIpc.MaxScreenshotBase64"/></summary>
/// <summary>Method — <see cref="ScreenshotMethod"/>; Note — GPU usuli ishlamagan bo'lsa sababi (diagnostika)</summary>
public sealed record ScreenshotResultData(
    string RequestId, string? Image, int? Width, int? Height, string? Error, string? Method = null, string? Note = null);

/// <summary>Bitta ulanish (pipe yoki boshqa oqim) ustida xabar almashish.</summary>
public sealed class IpcChannel : IAsyncDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() },
    };

    private readonly Stream _stream;
    private readonly StreamReader _reader;
    private readonly SemaphoreSlim _writeLock = new(1, 1);

    public IpcChannel(Stream stream)
    {
        _stream = stream;
        _reader = new StreamReader(stream, new UTF8Encoding(false), false, 4096, leaveOpen: true);
    }

    public async Task SendAsync<T>(string type, T data, CancellationToken ct = default)
    {
        var line = JsonSerializer.Serialize(new { type, data }, Json) + "\n";
        var bytes = Encoding.UTF8.GetBytes(line);
        await _writeLock.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            await _stream.WriteAsync(bytes, ct).ConfigureAwait(false);
            await _stream.FlushAsync(ct).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public Task SendAsync(string type, CancellationToken ct = default) => SendAsync<object?>(type, null, ct);

    /// <summary>null — ulanish yopildi</summary>
    public async Task<IpcEnvelope?> ReceiveAsync(CancellationToken ct = default)
    {
        while (true)
        {
            var line = await _reader.ReadLineAsync(ct).ConfigureAwait(false);
            if (line is null) return null;
            if (line.Length == 0) continue;
            if (line.Length > ShellIpc.MaxLineLength) throw new InvalidDataException("IPC xabari juda katta");
            var env = JsonSerializer.Deserialize<IpcEnvelope>(line, Json);
            if (env is not null && !string.IsNullOrEmpty(env.Type)) return env;
        }
    }

    public static T? Read<T>(IpcEnvelope env) =>
        env.Data is { } d ? d.Deserialize<T>(Json) : default;

    public async ValueTask DisposeAsync()
    {
        _reader.Dispose();
        await _stream.DisposeAsync().ConfigureAwait(false);
        _writeLock.Dispose();
    }
}
