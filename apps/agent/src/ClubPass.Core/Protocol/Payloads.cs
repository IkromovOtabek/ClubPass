using System.Text.Json;

namespace ClubPass.Core.Protocol;

// Payload'lar packages/shared/src/ws-events.ts'dagi zod sxemalariga mos (camelCase JSON).
// Pul — tiyin, raqamli satr ko'rinishida keladi.

public sealed record AgentPin(string Salt, int Iterations, string Hash);

public sealed record AgentConfigPayload(AgentPin? AdminPin);

public sealed record AgentReadyPayload(
    string PcId,
    int Number,
    string ClubName,
    string ZoneName,
    string Status,
    AgentConfigPayload Config);

public sealed record QrTokenPayload(string Token, string Url, DateTimeOffset ExpiresAt);

public sealed record SessionStartPayload(
    string SessionId,
    DateTimeOffset StartedAt,
    DateTimeOffset PaidUntil,
    string Balance,
    string PricePerMinute,
    string Signature,
    DateTimeOffset ServerTime);

public sealed record SessionTickPayload(
    string SessionId,
    DateTimeOffset PaidUntil,
    string Balance,
    string Signature,
    DateTimeOffset ServerTime);

public sealed record SessionWarningPayload(string SessionId, int MinutesLeft, string Balance);

public sealed record SessionEndPayload(string SessionId, string Reason);

public sealed record PcLockPayload(bool Maintenance);

public sealed record AgentHelloPayload(string Version, string? Hostname);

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

    /// <summary>Lokal: aloqa yo'q va to'langan vaqt tugadi</summary>
    public const string PaidTimeOver = "PAID_TIME_OVER";
}
