using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace ClubPass.Core.Security;

/// <summary>
/// paidUntil imzosi (ws-events.ts): HMAC_SHA256(key = sha256(agentKey) hex satri,
/// "{pcId}|{sessionId}|{paidUntilMs}") hex. Server kalitning faqat hash'ini biladi.
/// </summary>
public sealed class PaidUntilSignature
{
    private readonly byte[] _key;

    public PaidUntilSignature(string agentKey)
    {
        var hashHex = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(agentKey))).ToLowerInvariant();
        _key = Encoding.UTF8.GetBytes(hashHex);
    }

    public string Sign(string pcId, string sessionId, DateTimeOffset paidUntil)
    {
        var message = string.Join(
            '|',
            pcId,
            sessionId,
            paidUntil.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture));
        return Convert.ToHexString(HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes(message))).ToLowerInvariant();
    }

    public bool Verify(string pcId, string sessionId, DateTimeOffset paidUntil, string signature)
    {
        if (signature.Length != 64) return false;
        byte[] actual;
        try
        {
            actual = Convert.FromHexString(signature);
        }
        catch (FormatException)
        {
            return false;
        }
        var expected = Convert.FromHexString(Sign(pcId, sessionId, paidUntil));
        return CryptographicOperations.FixedTimeEquals(expected, actual);
    }
}
