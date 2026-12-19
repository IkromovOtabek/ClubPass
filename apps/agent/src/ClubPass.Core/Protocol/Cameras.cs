namespace ClubPass.Core.Protocol;

// Kameralar (packages/shared/src/cameras.ts) — klubdagi agent relay vazifasini bajaradi.

/// <summary>`camera.probe`: kameraga ulanib ko'rish; <see cref="Paths"/> ketma-ket sinaladi</summary>
public sealed record CameraProbeRequestPayload(
    string RequestId,
    string Host,
    int Port,
    IReadOnlyList<string> Paths,
    string? Username,
    string? Password);

/// <summary>`agent.cameraProbeResult`</summary>
public sealed record CameraProbeResultPayload(
    string RequestId,
    bool Ok,
    string? Path = null,
    string? Codec = null,
    string? Error = null,
    string? Message = null);

/// <summary>`camera.discover`</summary>
public sealed record CameraDiscoverRequestPayload(string RequestId);

/// <param name="Serial">SADP (Hikvision/EZVIZ) javobidagi `DeviceSN` — yorliqdagi seriya uning oxiri</param>
public sealed record DiscoveredCamera(
    string Ip,
    int? Port = null,
    string? Name = null,
    string? Hardware = null,
    string? Serial = null,
    string? Mac = null);

/// <summary>`agent.cameraDiscoverResult`</summary>
public sealed record CameraDiscoverResultPayload(
    string RequestId,
    IReadOnlyList<DiscoveredCamera> Devices,
    string? Error = null);

/// <summary>`camera.stream`: oqimni boshlash yoki ijarasini uzaytirish (idempotent)</summary>
public sealed record CameraStreamPayload(
    string CameraId,
    string Host,
    int Port,
    string Path,
    string? Username,
    string? Password,
    string PublishUrl,
    int LeaseSec,
    bool Transcode);

/// <summary>`camera.streamStop`</summary>
public sealed record CameraStreamStopPayload(string CameraId);

/// <summary>`agent.cameraStatus`</summary>
public sealed record CameraStatusPayload(
    string CameraId,
    string State,
    string? Error = null,
    string? Message = null,
    string? Codec = null);

/// <summary>CAMERA_STATES</summary>
public static class CameraState
{
    public const string Starting = "starting";
    public const string Live = "live";
    public const string Error = "error";
    public const string Stopped = "stopped";
}

/// <summary>CAMERA_ERROR_CODES</summary>
public static class CameraError
{
    public const string Unreachable = "UNREACHABLE";
    public const string Timeout = "TIMEOUT";
    public const string NotRtsp = "NOT_RTSP";
    public const string AuthFailed = "AUTH_FAILED";
    public const string NotFound = "NOT_FOUND";
    public const string Unsupported = "UNSUPPORTED";
    public const string FfmpegMissing = "FFMPEG_MISSING";
    public const string PublishFailed = "PUBLISH_FAILED";
    public const string Error = "ERROR";
}
