using System.Security.Cryptography;
using System.Text;
using ClubPass.Core.Protocol;
using ClubPass.Core.Time;

namespace ClubPass.Core.Security;

public enum PinCheckResult
{
    Ok,
    Wrong,
    NotConfigured,
    TooManyAttempts,
}

/// <summary>
/// Texnik rejim PIN'i: PBKDF2-HMAC-SHA256 (server bilan bir xil, apps/api/src/clubs/agent-pin.ts).
/// Offline ham ishlaydi. 5 ta noto'g'ri urinishdan keyin 5 daqiqa bloklanadi.
/// </summary>
public sealed class AdminPinVerifier
{
    public const int MaxAttempts = 5;
    public static readonly TimeSpan Lockout = TimeSpan.FromMinutes(5);

    private readonly IMonotonicClock _clock;
    private int _failures;
    private TimeSpan? _lockedUntil;

    public AdminPinVerifier(IMonotonicClock clock) => _clock = clock;

    public PinCheckResult Check(AgentPin? pin, string input)
    {
        if (pin is null) return PinCheckResult.NotConfigured;
        if (_lockedUntil is { } until)
        {
            if (_clock.Elapsed < until) return PinCheckResult.TooManyAttempts;
            _lockedUntil = null;
            _failures = 0;
        }

        if (Matches(pin, input))
        {
            _failures = 0;
            return PinCheckResult.Ok;
        }
        if (++_failures >= MaxAttempts) _lockedUntil = _clock.Elapsed + Lockout;
        return PinCheckResult.Wrong;
    }

    internal static bool Matches(AgentPin pin, string input)
    {
        if (input.Length is < 4 or > 8 || !input.All(char.IsAsciiDigit)) return false;
        if (pin.Iterations is < 1 or > 5_000_000) return false;
        try
        {
            var expected = Convert.FromHexString(pin.Hash);
            var actual = Rfc2898DeriveBytes.Pbkdf2(
                Encoding.UTF8.GetBytes(input),
                Convert.FromHexString(pin.Salt),
                pin.Iterations,
                HashAlgorithmName.SHA256,
                expected.Length);
            return CryptographicOperations.FixedTimeEquals(expected, actual);
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
