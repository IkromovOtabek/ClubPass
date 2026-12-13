namespace ClubPass.Core.Protocol;

/// <summary>
/// `pc.screenStream`: ekranni media serverga uzatish. Server har ~10 s qayta yuboradi (ijara);
/// kelmay qolsa oqim <see cref="LeaseSec"/> dan keyin o'zi to'xtaydi. Control — `pc.input` ruxsati.
/// </summary>
public sealed record PcScreenStreamPayload(string PublishUrl, int LeaseSec, int Fps, int MaxWidth, bool Control);

/// <summary>`agent.screenStatus` (<see cref="ScreenState"/>, xato kodi <see cref="ScreenError"/>)</summary>
public sealed record AgentScreenStatusPayload(string State, string? Error = null, string? Message = null);

/// <summary>
/// Kiritish hodisasi (`t`: move | down | up | wheel | key). X/Y — kadrga nisbatan 0..1,
/// B — tugma (0 chap, 1 o'rta, 2 o'ng), Dy — g'ildirak (+1 pastga), Code — DOM `KeyboardEvent.code`.
/// </summary>
public sealed record ScreenInputEvent(
    string T,
    double? X = null,
    double? Y = null,
    int? B = null,
    int? Dy = null,
    string? Code = null,
    bool? Down = null);

public sealed record PcInputPayload(IReadOnlyList<ScreenInputEvent> Events);

public static class ScreenState
{
    public const string Starting = "starting";
    public const string Live = "live";
    public const string Stopped = "stopped";
    public const string Error = "error";
}

public static class ScreenError
{
    public const string FfmpegMissing = "FFMPEG_MISSING";
    /// <summary>Foydalanuvchi sessiyasida Shell yo'q (ekranni faqat u yozadi)</summary>
    public const string NoShell = "NO_SHELL";
    public const string Capture = "CAPTURE";
    public const string PublishFailed = "PUBLISH_FAILED";
}
