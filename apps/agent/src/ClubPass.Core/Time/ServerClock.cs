using System.Diagnostics;

namespace ClubPass.Core.Time;

/// <summary>Monoton soat: Windows soati o'zgartirilsa ham orqaga/oldinga sakramaydi.</summary>
public interface IMonotonicClock
{
    TimeSpan Elapsed { get; }
}

public sealed class StopwatchClock : IMonotonicClock
{
    private readonly long _start = Stopwatch.GetTimestamp();

    public TimeSpan Elapsed => Stopwatch.GetElapsedTime(_start);
}

/// <summary>
/// Server vaqti: oxirgi `serverTime` + shundan beri o'tgan monoton vaqt. Agent hech qachon
/// kompyuterning o'z soatiga ishonmaydi (mijoz uni o'zgartirib, vaqtni cho'zishi mumkin).
/// </summary>
public sealed class ServerClock
{
    private readonly IMonotonicClock _mono;
    private DateTimeOffset? _anchorServer;
    private TimeSpan _anchorElapsed;

    public ServerClock(IMonotonicClock mono) => _mono = mono;

    public bool IsSynced => _anchorServer is not null;

    public void Sync(DateTimeOffset serverTime)
    {
        _anchorServer = serverTime;
        _anchorElapsed = _mono.Elapsed;
    }

    /// <summary>null — hali sinxronlanmagan (paidUntil'ni tekshirib bo'lmaydi → qulf)</summary>
    public DateTimeOffset? Now => _anchorServer is { } anchor ? anchor + (_mono.Elapsed - _anchorElapsed) : null;

    public TimeSpan MonotonicElapsed => _mono.Elapsed;
}
