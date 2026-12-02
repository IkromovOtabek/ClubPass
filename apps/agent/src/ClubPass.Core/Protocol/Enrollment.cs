using System.Text.Json.Serialization;

namespace ClubPass.Core.Protocol;

// Kompyuterni ulash (enrollment) va LAN skaneri — packages/shared/src/enrollment.ts'ga mos.
// Server sxemasida ixtiyoriy maydonlar null qabul qilmaydi: noma'lum qiymat yuborilmaydi.

/// <summary>EnrollmentStatusValues</summary>
public static class EnrollmentStatus
{
    /// <summary>Klub hali noma'lum: ekranda ulanish kodi</summary>
    public const string Unclaimed = "UNCLAIMED";

    /// <summary>Klub ma'lum (token yoki kod), admin tasdiqlashini kutmoqda</summary>
    public const string Pending = "PENDING";

    public const string Approved = "APPROVED";
    public const string Rejected = "REJECTED";
}

/// <summary>NetConnectionTypeValues</summary>
public static class NetConnectionType
{
    public const string Ethernet = "ETHERNET";
    public const string Wifi = "WIFI";
    public const string Other = "OTHER";
    public const string Unknown = "UNKNOWN";
}

/// <summary>ENROLL_* doimiylari</summary>
public static class EnrollmentProtocol
{
    /// <summary>ENROLL_TOKEN_PREFIX</summary>
    public const string TokenPrefix = "cpe_";

    /// <summary>ENROLL_POLL_SEC</summary>
    public const int PollSec = 5;
}

/// <summary>Kompyuter ma'lumoti: ro'yxatdan o'tishda va har ulanishda `agent.info`</summary>
public sealed record DeviceInfo
{
    public required string Hostname { get; init; }

    /// <summary>"AA:BB:CC:DD:EE:FF"</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MacAddress { get; init; }

    /// <summary>IPv4</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LocalIp { get; init; }

    /// <summary><see cref="NetConnectionType"/></summary>
    public string ConnectionType { get; init; } = NetConnectionType.Unknown;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? LinkSpeedMbps { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? OsVersion { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Cpu { get; init; }

    /// <summary>GB, bir xona aniqlik</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? RamGb { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Gpu { get; init; }

    /// <summary>Tizim diski hajmi, GB</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? DiskGb { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? AgentVersion { get; init; }
}

/// <summary>`POST /agent/enroll` so'rovi</summary>
public sealed record AgentEnrollRequest(
    string DeviceId,
    string DeviceSecret,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EnrollToken,
    DeviceInfo Info);

/// <summary>`POST /agent/enroll/status` so'rovi</summary>
public sealed record AgentEnrollStatusRequest(string DeviceId, string DeviceSecret);

/// <summary>`agent/enroll` va `agent/enroll/status` javobi</summary>
public sealed record AgentEnrollState(
    string EnrollmentId,
    string Status,
    string? ClaimCode,
    DateTimeOffset? ClaimExpiresAt,
    string? ClubName,
    string? AgentKey,
    string? PcId,
    int? PcNumber);

/// <summary>`pc.lanScan`</summary>
public sealed record LanScanRequestPayload(string ScanId);

public sealed record LanDevice(
    string Ip,
    string Mac,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Hostname);

/// <summary>`agent.lanScanResult`</summary>
public sealed record LanScanResultPayload(
    string ScanId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Subnet,
    IReadOnlyList<LanDevice> Devices);
