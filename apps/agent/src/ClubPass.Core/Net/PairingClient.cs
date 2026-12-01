using System.Net;
using System.Net.Http.Json;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Net;

public sealed class PairingException(string message) : Exception(message);

/// <summary>Agentni ro'yxatdan o'tkazish: admin paneldan olingan bir martalik kod → agent kaliti.</summary>
public static class PairingClient
{
    public static async Task<PairResult> PairAsync(
        string serverUrl,
        string code,
        string? hostname,
        HttpClient? http = null,
        CancellationToken ct = default)
    {
        var client = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        try
        {
            var url = new Uri(new Uri(serverUrl.TrimEnd('/') + "/"), "agent/pair");
            using var res = await client
                .PostAsJsonAsync(url, new { code = code.Trim().ToUpperInvariant(), hostname }, ProtocolJson.Options, ct)
                .ConfigureAwait(false);
            if (res.IsSuccessStatusCode)
            {
                return await res.Content.ReadFromJsonAsync<PairResult>(ProtocolJson.Options, ct).ConfigureAwait(false)
                    ?? throw new PairingException("Server javobi bo'sh");
            }
            throw new PairingException(res.StatusCode switch
            {
                HttpStatusCode.BadRequest => "Kod 8 ta belgidan iborat bo'lishi kerak",
                HttpStatusCode.Gone => "Kod noto'g'ri yoki muddati o'tgan — admin paneldan yangisini oling",
                HttpStatusCode.Conflict => "Kompyuter band — sessiya tugagach qayta urinib ko'ring",
                HttpStatusCode.TooManyRequests => "Juda ko'p urinish — bir daqiqadan keyin qayta urining",
                _ => "Server xatosi: " + (int)res.StatusCode,
            });
        }
        catch (HttpRequestException e)
        {
            throw new PairingException("Serverga ulanib bo'lmadi: " + e.Message);
        }
        finally
        {
            if (http is null) client.Dispose();
        }
    }
}
