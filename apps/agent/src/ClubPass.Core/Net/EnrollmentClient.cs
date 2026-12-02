using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ClubPass.Core.Protocol;
using Microsoft.Extensions.Logging;

namespace ClubPass.Core.Net;

public enum EnrollmentError
{
    /// <summary>Server javob bermadi yoki 5xx — keyinroq qayta urinish</summary>
    Network,

    /// <summary>404: ulanish so'rovi topilmadi (masalan admin o'chirgan) — qayta `agent/enroll`</summary>
    NotFound,

    /// <summary>409: bu deviceId boshqa sir bilan band — yangi identifikator kerak</summary>
    Conflict,

    /// <summary>Token noto'g'ri, muddati o'tgan yoki so'rov rad etildi (400/401/403/410)</summary>
    Rejected,

    TooManyRequests,
}

public sealed class EnrollmentException(EnrollmentError kind, string message) : Exception(message)
{
    public EnrollmentError Kind { get; } = kind;
}

/// <summary>Kompyuterni ulash: `POST /agent/enroll` va `POST /agent/enroll/status` (kalitsiz HTTP).</summary>
public sealed class EnrollmentClient : IDisposable
{
    private readonly HttpClient _http;
    private readonly bool _ownsHttp;
    private readonly Uri _base;

    public EnrollmentClient(string serverUrl, HttpClient? http = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(serverUrl);
        _base = new Uri(serverUrl.Trim().TrimEnd('/') + "/");
        _ownsHttp = http is null;
        _http = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
    }

    public Task<AgentEnrollState> EnrollAsync(AgentEnrollRequest request, CancellationToken ct = default) =>
        PostAsync("agent/enroll", request, ct);

    public Task<AgentEnrollState> StatusAsync(string deviceId, string deviceSecret, CancellationToken ct = default) =>
        PostAsync("agent/enroll/status", new AgentEnrollStatusRequest(deviceId, deviceSecret), ct);

    private async Task<AgentEnrollState> PostAsync<T>(string path, T body, CancellationToken ct)
    {
        try
        {
            using var res = await _http.PostAsJsonAsync(new Uri(_base, path), body, ProtocolJson.Options, ct)
                .ConfigureAwait(false);
            if (res.IsSuccessStatusCode)
            {
                return await res.Content.ReadFromJsonAsync<AgentEnrollState>(ProtocolJson.Options, ct).ConfigureAwait(false)
                    ?? throw new EnrollmentException(EnrollmentError.Network, "Server javobi bo'sh");
            }
            throw res.StatusCode switch
            {
                HttpStatusCode.NotFound => new EnrollmentException(EnrollmentError.NotFound, "Ulanish so'rovi topilmadi"),
                HttpStatusCode.Conflict => new EnrollmentException(EnrollmentError.Conflict, "Qurilma identifikatori band"),
                HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.Gone =>
                    new EnrollmentException(EnrollmentError.Rejected,
                        await ServerMessageAsync(res, ct).ConfigureAwait(false)
                        ?? "O'rnatish tokeni noto'g'ri yoki muddati o'tgan — admin paneldan yangisini oling"),
                HttpStatusCode.TooManyRequests =>
                    new EnrollmentException(EnrollmentError.TooManyRequests, "Juda ko'p urinish — birozdan keyin qayta urining"),
                _ => new EnrollmentException(EnrollmentError.Network, "Server xatosi: " + (int)res.StatusCode),
            };
        }
        catch (HttpRequestException e)
        {
            throw new EnrollmentException(EnrollmentError.Network, "Serverga ulanib bo'lmadi: " + e.Message);
        }
        catch (TaskCanceledException e) when (!ct.IsCancellationRequested)
        {
            throw new EnrollmentException(EnrollmentError.Network, "Server javob bermadi: " + e.Message);
        }
        catch (JsonException e)
        {
            throw new EnrollmentException(EnrollmentError.Network, "Server javobi noto'g'ri: " + e.Message);
        }
    }

    /// <summary>Server xato javobidagi `message` (satr bo'lsa)</summary>
    private static async Task<string?> ServerMessageAsync(HttpResponseMessage res, CancellationToken ct)
    {
        try
        {
            var body = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(body);
            return doc.RootElement.ValueKind == JsonValueKind.Object &&
                   doc.RootElement.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.String
                ? DeviceInfoCollector.Clip(m.GetString(), 300)
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public void Dispose()
    {
        if (_ownsHttp) _http.Dispose();
    }
}

/// <summary>Ulanish jarayonining joriy holati (ekran uchun)</summary>
/// <param name="State">Oxirgi server javobi; hali javob bo'lmasa null</param>
/// <param name="Online">Oxirgi so'rov muvaffaqiyatli bo'ldimi</param>
public sealed record EnrollProgress(AgentEnrollState? State, bool Online, string? Error);

/// <summary>Agent identifikatori (deviceId + sir) va ixtiyoriy klub tokeni</summary>
public sealed record EnrollIdentity(string DeviceId, string DeviceSecret, string? EnrollToken);

/// <summary>
/// Ulanishni kutish sikli: avval `agent/enroll` (ma'lumot yangilanadi), keyin har
/// <see cref="EnrollmentProtocol.PollSec"/> soniyada holat. Tasdiqlanib kalit kelganda qaytadi —
/// chaqiruvchi kalitni darhol saqlashi shart (server uni faqat bir marta beradi).
/// </summary>
public sealed class EnrollmentRunner
{
    private readonly EnrollmentClient _client;
    private readonly Func<DeviceInfo> _info;
    private readonly Func<EnrollIdentity> _regenerate;
    private readonly ILogger _log;
    private EnrollIdentity _identity;

    /// <param name="regenerate">409 bo'lganda: yangi identifikator yaratib saqlaydi</param>
    public EnrollmentRunner(
        EnrollmentClient client,
        EnrollIdentity identity,
        Func<DeviceInfo> info,
        Func<EnrollIdentity> regenerate,
        ILogger log)
    {
        _client = client;
        _identity = identity;
        _info = info;
        _regenerate = regenerate;
        _log = log;
    }

    public TimeSpan PollInterval { get; init; } = TimeSpan.FromSeconds(EnrollmentProtocol.PollSec);
    public TimeSpan RejectedInterval { get; init; } = TimeSpan.FromSeconds(60);
    public TimeSpan MaxBackoff { get; init; } = TimeSpan.FromSeconds(30);

    public event Action<EnrollProgress>? Progress;

    /// <summary>Tasdiqlangan holat (AgentKey bor); bekor qilinsa <see cref="OperationCanceledException"/>.</summary>
    public async Task<AgentEnrollState> RunAsync(CancellationToken ct)
    {
        var needEnroll = true;
        AgentEnrollState? last = null;
        var backoff = PollInterval;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            TimeSpan wait;
            try
            {
                last = needEnroll
                    ? await _client.EnrollAsync(
                        new AgentEnrollRequest(_identity.DeviceId, _identity.DeviceSecret, _identity.EnrollToken, SafeInfo()), ct)
                        .ConfigureAwait(false)
                    : await _client.StatusAsync(_identity.DeviceId, _identity.DeviceSecret, ct).ConfigureAwait(false);
                needEnroll = false;
                backoff = PollInterval;
                Progress?.Invoke(new EnrollProgress(last, true, null));

                if (last.Status == EnrollmentStatus.Approved && !string.IsNullOrEmpty(last.AgentKey)) return last;
                wait = last.Status switch
                {
                    EnrollmentStatus.Rejected => RejectedInterval,
                    // Kalit avval berilgan, lekin saqlanmay qolgan — admin so'rovni o'chirsa 404 bilan qayta boshlanadi
                    EnrollmentStatus.Approved => RejectedInterval,
                    _ => PollInterval,
                };
                if (last.Status == EnrollmentStatus.Approved)
                    _log.LogError("Ulanish tasdiqlangan, lekin kalit kelmadi — admin panelda so'rovni o'chirib, qayta ulang");
            }
            catch (EnrollmentException e) when (e.Kind == EnrollmentError.NotFound)
            {
                _log.LogWarning("Ulanish so'rovi serverda topilmadi — qayta yuboriladi");
                needEnroll = true;
                wait = TimeSpan.FromSeconds(1);
            }
            catch (EnrollmentException e) when (e.Kind == EnrollmentError.Conflict)
            {
                _log.LogWarning("Qurilma identifikatori band — yangisi yaratiladi");
                _identity = _regenerate();
                needEnroll = true;
                wait = TimeSpan.FromSeconds(1);
            }
            catch (EnrollmentException e) when (e.Kind == EnrollmentError.Rejected && needEnroll && _identity.EnrollToken is not null)
            {
                // Token eskirgan/noto'g'ri — tokensiz davom etamiz: ekranda ulanish kodi chiqadi
                _log.LogWarning("O'rnatish tokeni qabul qilinmadi ({Message}) — ulanish kodi rejimiga o'tiladi", e.Message);
                _identity = _identity with { EnrollToken = null };
                wait = TimeSpan.FromSeconds(1);
            }
            catch (EnrollmentException e)
            {
                _log.LogWarning("Ulanish holati olinmadi: {Message}", e.Message);
                Progress?.Invoke(new EnrollProgress(last, false, e.Message));
                wait = backoff;
                backoff = TimeSpan.FromTicks(Math.Min(backoff.Ticks * 2, MaxBackoff.Ticks));
            }
            await Task.Delay(wait, ct).ConfigureAwait(false);
        }
    }

    private DeviceInfo SafeInfo()
    {
        try
        {
            return _info();
        }
        catch (Exception e)
        {
            _log.LogWarning("Kompyuter ma'lumoti yig'ilmadi: {Message}", e.Message);
            return new DeviceInfo { Hostname = DeviceInfoCollector.Clip(Environment.MachineName) ?? "PC" };
        }
    }
}
