using ClubPass.Core.Protocol;
using ClubPass.Core.Security;
using ClubPass.Core.Time;

namespace ClubPass.Core.Tests;

internal sealed class FakeMonotonic : IMonotonicClock
{
    public TimeSpan Elapsed { get; private set; }

    public void Advance(TimeSpan by) => Elapsed += by;
}

/// <summary>Server tomonini taqlid qiladi: to'g'ri imzolangan payload'lar.</summary>
internal sealed class FakeServer
{
    public const string AgentKey = "cpa_test-vector-key";
    public const string PcId = "11111111-2222-4333-8444-555555555555";
    public const string SessionId = "66666666-7777-4888-9999-aaaaaaaaaaaa";

    private readonly PaidUntilSignature _sig = new(AgentKey);

    public DateTimeOffset Now { get; set; } = new(2026, 12, 1, 10, 0, 0, TimeSpan.Zero);

    public static AgentReadyPayload Ready(string status = PcStatus.Idle, AgentPin? pin = null) =>
        new(PcId, 7, "Cyber Arena", "Standart", status, new AgentConfigPayload(pin));

    public SessionStartPayload Start(TimeSpan paidFor, long balance = 10_000, long perMinute = 100) =>
        new(SessionId, Now, Now + paidFor, Inv(balance), Inv(perMinute), PayMode.Wallet, Inv(perMinute), null,
            _sig.Sign(PcId, SessionId, Now + paidFor), Now);

    /// <summary>Admin ochgan naqd sessiya</summary>
    public SessionStartPayload StartCash(long perMinute = 100, int? prepaidMinutes = null) =>
        new(SessionId, Now, Now + TimeSpan.FromMinutes(1), "0", Inv(perMinute), PayMode.Cash, Inv(perMinute),
            prepaidMinutes, _sig.Sign(PcId, SessionId, Now + TimeSpan.FromMinutes(1)), Now);

    public SessionTickPayload Tick(DateTimeOffset paidUntil, long balance, long totalCharged = 0) =>
        new(SessionId, paidUntil, Inv(balance), Inv(totalCharged), _sig.Sign(PcId, SessionId, paidUntil), Now);

    public static OrderView Order(string id, string status, string? sessionId = SessionId, int minute = 0) =>
        new(id, PcId, 7, sessionId, status, "CASH", "2400000", false, null, null,
            [new OrderLine("Chips", "800000", 3)], new DateTimeOffset(2026, 12, 1, 10, minute, 0, TimeSpan.Zero));

    private static string Inv(long v) => v.ToString(System.Globalization.CultureInfo.InvariantCulture);
}
