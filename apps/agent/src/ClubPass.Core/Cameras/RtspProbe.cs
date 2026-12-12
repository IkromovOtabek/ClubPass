using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Cameras;

/// <summary>Kameraga ulanib ko'rish natijasi (<see cref="CameraError"/> kodlari bilan)</summary>
public sealed record RtspProbeResult(bool Ok, string? Path, string? Codec, string? Error, string? Message);

/// <summary>
/// Kameraga RTSP DESCRIBE yuborib ulanishni tekshiradi (ffmpeg'siz, bir necha yuz ms): manzil ochiqmi,
/// RTSP xizmatimi, login/parol (Basic yoki Digest) to'g'rimi, yo'l bormi va video formati qanday.
/// Xatolar admin panelda aniq izohlanadi — "ulanmadi" emas, "parol noto'g'ri" / "yo'l topilmadi".
/// </summary>
public static partial class RtspProbe
{
    public static readonly TimeSpan StepTimeout = TimeSpan.FromSeconds(4);
    private const int MaxHeaderBytes = 16 * 1024;
    private const int MaxBodyBytes = 64 * 1024;

    /// <summary>Yo'llarni ketma-ket sinaydi: birinchi ishlagani qaytadi. Manzil/parol xatosida to'xtaydi.</summary>
    public static async Task<RtspProbeResult> ProbePathsAsync(
        string host, int port, IReadOnlyList<string> paths, string? user, string? pass, CancellationToken ct)
    {
        RtspProbeResult? last = null;
        foreach (var path in paths)
        {
            ct.ThrowIfCancellationRequested();
            var r = await ProbeAsync(host, port, path, user, pass, ct).ConfigureAwait(false);
            if (r.Ok) return r;
            last = r;
            // Faqat "yo'l topilmadi" bo'lsa keyingi yo'l sinaladi; boshqa xatolar yo'lga bog'liq emas
            if (r.Error is not (CameraError.NotFound or CameraError.Unsupported)) return r;
        }
        return last ?? new RtspProbeResult(false, null, null, CameraError.NotFound, "Yo'l berilmagan");
    }

    public static async Task<RtspProbeResult> ProbeAsync(
        string host, int port, string path, string? user, string? pass, CancellationToken ct)
    {
        var uri = BuildUri(host, port, path);
        try
        {
            using var conn = await RtspConnection.OpenAsync(host, port, ct).ConfigureAwait(false);
            var res = await conn.DescribeAsync(uri, null, ct).ConfigureAwait(false);
            if (res.Status == 401)
            {
                if (string.IsNullOrEmpty(user))
                    return Fail(CameraError.AuthFailed, "Kamera login va parol so'radi", path);
                var challenge = PickChallenge(res.Headers);
                if (challenge is null)
                    return Fail(CameraError.AuthFailed, "Kamera noma'lum autentifikatsiya so'radi", path);
                // Nonce ulanishga bog'langan bo'lishi mumkin — o'sha ulanishda qayta so'raymiz
                RtspResponse authed;
                try
                {
                    authed = await conn.DescribeAsync(uri, BuildAuthorization(challenge, "DESCRIBE", uri, user, pass ?? ""), ct)
                        .ConfigureAwait(false);
                }
                catch (Exception e) when (e is IOException or RtspFormatException or SocketException)
                {
                    // Kamera 401 dan keyin ulanishni yopdi (bunday kameralar nonce'ni ulanishga bog'lamaydi):
                    // yangi ulanishda o'sha javob bilan
                    using var again = await RtspConnection.OpenAsync(host, port, ct).ConfigureAwait(false);
                    authed = await again.DescribeAsync(uri, BuildAuthorization(challenge, "DESCRIBE", uri, user, pass ?? ""), ct)
                        .ConfigureAwait(false);
                }
                if (authed.Status == 401)
                    return Fail(CameraError.AuthFailed, "Login yoki parol noto'g'ri", path);
                res = authed;
            }
            return Interpret(res, path);
        }
        catch (RtspFormatException e)
        {
            return Fail(CameraError.NotRtsp, e.Message, path);
        }
        catch (SocketException e) when (e.SocketErrorCode == SocketError.TimedOut)
        {
            return Fail(CameraError.Timeout, "Kamera javob bermadi (" + host + ":" + port + ")", path);
        }
        catch (SocketException e)
        {
            return Fail(CameraError.Unreachable, "Ulanib bo'lmadi: " + host + ":" + port + " (" + e.SocketErrorCode + ")", path);
        }
        catch (TimeoutException)
        {
            return Fail(CameraError.Timeout, "Kamera javob bermadi (" + host + ":" + port + ")", path);
        }
        catch (IOException e)
        {
            return Fail(CameraError.NotRtsp, "Ulanish uzildi: " + e.Message, path);
        }
    }

    private static RtspProbeResult Fail(string code, string message, string path) => new(false, path, null, code, message);

    internal static RtspProbeResult Interpret(RtspResponse res, string path)
    {
        switch (res.Status)
        {
            case 200:
                var codec = VideoCodec(res.Body);
                return codec is null
                    ? new RtspProbeResult(false, path, null, CameraError.Unsupported, "Bu yo'lda video oqim yo'q")
                    : new RtspProbeResult(true, path, codec, null, null);
            case 404:
            case 454:
                return Fail(CameraError.NotFound, "RTSP yo'li topilmadi: " + path, path);
            case 403:
                return Fail(CameraError.AuthFailed, "Kamera bu foydalanuvchiga ruxsat bermadi (403)", path);
            default:
                // Ba'zi NVR'lar noto'g'ri kanal/yo'lga 400/500 qaytaradi
                var code = res.Status is 400 or 500 or 503 ? CameraError.NotFound : CameraError.Error;
                return Fail(code, "Kamera javobi: " + res.Status + " " + res.Reason, path);
        }
    }

    internal static string BuildUri(string host, int port, string path)
    {
        if (!path.StartsWith('/')) path = "/" + path;
        return "rtsp://" + host + ":" + port + path;
    }

    // --- Protokol ---

    internal sealed record RtspResponse(int Status, string Reason, IReadOnlyList<KeyValuePair<string, string>> Headers, string Body);

    internal sealed class RtspFormatException(string message) : Exception(message);

    /// <summary>Bitta TCP ulanish: so'rovlar ketma-ket (CSeq oshib boradi), har qadam <see cref="StepTimeout"/></summary>
    private sealed class RtspConnection : IDisposable
    {
        private readonly TcpClient _tcp;
        private readonly NetworkStream _stream;
        private int _cseq;

        private RtspConnection(TcpClient tcp)
        {
            _tcp = tcp;
            _stream = tcp.GetStream();
        }

        public static async Task<RtspConnection> OpenAsync(string host, int port, CancellationToken ct)
        {
            var tcp = new TcpClient { NoDelay = true };
            using var stepCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            stepCts.CancelAfter(StepTimeout);
            try
            {
                await tcp.ConnectAsync(host, port, stepCts.Token).ConfigureAwait(false);
                return new RtspConnection(tcp);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                tcp.Dispose();
                throw new TimeoutException();
            }
            catch
            {
                tcp.Dispose();
                throw;
            }
        }

        public async Task<RtspResponse> DescribeAsync(string uri, string? authorization, CancellationToken ct)
        {
            using var stepCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            stepCts.CancelAfter(StepTimeout);
            var req = new StringBuilder()
                .Append("DESCRIBE ").Append(uri).Append(" RTSP/1.0\r\n")
                .Append("CSeq: ").Append(++_cseq).Append("\r\n")
                .Append("Accept: application/sdp\r\n")
                .Append("User-Agent: ClubPass\r\n");
            if (authorization is not null) req.Append("Authorization: ").Append(authorization).Append("\r\n");
            req.Append("\r\n");
            try
            {
                await _stream.WriteAsync(Encoding.ASCII.GetBytes(req.ToString()), stepCts.Token).ConfigureAwait(false);
                return await ReadResponseAsync(_stream, stepCts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                throw new TimeoutException();
            }
        }

        public void Dispose()
        {
            _stream.Dispose();
            _tcp.Dispose();
        }
    }

    private static async Task<RtspResponse> ReadResponseAsync(Stream stream, CancellationToken ct)
    {
        var buf = new byte[4096];
        var acc = new MemoryStream();
        int headerEnd;
        while ((headerEnd = IndexOfHeaderEnd(acc)) < 0)
        {
            if (acc.Length > MaxHeaderBytes) throw new RtspFormatException("Javob juda katta — bu RTSP port emas");
            var n = await stream.ReadAsync(buf, ct).ConfigureAwait(false);
            if (n == 0)
            {
                if (acc.Length == 0) throw new RtspFormatException("Kamera ulanishni yopdi — port RTSP emas");
                break;
            }
            acc.Write(buf, 0, n);
            if (acc.Length >= 5 && !LooksLikeRtsp(acc)) throw new RtspFormatException("Bu portda RTSP xizmati yo'q");
        }
        var all = acc.ToArray();
        if (headerEnd < 0) headerEnd = all.Length;
        var head = Encoding.Latin1.GetString(all, 0, headerEnd);
        var parsed = ParseHead(head);
        var length = 0;
        foreach (var (k, v) in parsed.Headers)
            if (k.Equals("Content-Length", StringComparison.OrdinalIgnoreCase) && !int.TryParse(v.Trim(), out length)) length = 0;
        length = Math.Clamp(length, 0, MaxBodyBytes);
        var bodyStart = Math.Min(all.Length, headerEnd + 4);
        var body = new MemoryStream();
        body.Write(all, bodyStart, all.Length - bodyStart);
        while (body.Length < length)
        {
            var n = await stream.ReadAsync(buf, ct).ConfigureAwait(false);
            if (n == 0) break;
            body.Write(buf, 0, n);
        }
        var text = Encoding.UTF8.GetString(body.GetBuffer(), 0, (int)Math.Min(body.Length, length));
        return parsed with { Body = text };
    }

    private static bool LooksLikeRtsp(MemoryStream acc)
    {
        var b = acc.GetBuffer();
        return b[0] == 'R' && b[1] == 'T' && b[2] == 'S' && b[3] == 'P' && b[4] == '/';
    }

    private static int IndexOfHeaderEnd(MemoryStream acc)
    {
        var b = acc.GetBuffer();
        for (var i = 0; i + 3 < acc.Length; i++)
            if (b[i] == '\r' && b[i + 1] == '\n' && b[i + 2] == '\r' && b[i + 3] == '\n') return i;
        return -1;
    }

    internal static RtspResponse ParseHead(string head)
    {
        var lines = head.Split("\r\n");
        var m = StatusLine().Match(lines[0]);
        if (!m.Success) throw new RtspFormatException("Bu portda RTSP xizmati yo'q");
        var headers = new List<KeyValuePair<string, string>>();
        foreach (var line in lines.Skip(1))
        {
            var i = line.IndexOf(':');
            if (i > 0) headers.Add(new(line[..i].Trim(), line[(i + 1)..].Trim()));
        }
        return new RtspResponse(int.Parse(m.Groups["code"].Value), m.Groups["reason"].Value.Trim(), headers, "");
    }

    /// <summary>SDP'dagi birinchi video oqim formati: H264, H265, MJPEG, ...</summary>
    internal static string? VideoCodec(string sdp)
    {
        var inVideo = false;
        string? payloadTypes = null;
        foreach (var raw in sdp.Split('\n'))
        {
            var line = raw.Trim();
            if (line.StartsWith("m=", StringComparison.Ordinal))
            {
                inVideo = line.StartsWith("m=video", StringComparison.Ordinal);
                if (inVideo)
                {
                    var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                    payloadTypes = parts.Length > 3 ? parts[3] : null;
                    if (payloadTypes == "26") return "MJPEG"; // statik RTP turi
                }
                continue;
            }
            if (!inVideo) continue;
            var rm = RtpMap().Match(line);
            if (rm.Success)
            {
                var name = rm.Groups["codec"].Value.ToUpperInvariant();
                return name switch
                {
                    "HEVC" => "H265",
                    "JPEG" => "MJPEG",
                    _ => name,
                };
            }
        }
        return inVideo || payloadTypes is not null ? "UNKNOWN" : null;
    }

    // --- Autentifikatsiya ---

    internal sealed record AuthChallenge(string Scheme, IReadOnlyDictionary<string, string> Params);

    /// <summary>WWW-Authenticate sarlavhalaridan Digest ustun (Basic parolni ochiq yuboradi)</summary>
    internal static AuthChallenge? PickChallenge(IEnumerable<KeyValuePair<string, string>> headers)
    {
        var all = headers
            .Where(h => h.Key.Equals("WWW-Authenticate", StringComparison.OrdinalIgnoreCase))
            .Select(h => ParseChallenge(h.Value))
            .Where(c => c is not null)
            .Cast<AuthChallenge>()
            .ToList();
        return all.Find(c => c.Scheme == "digest") ?? all.Find(c => c.Scheme == "basic");
    }

    internal static AuthChallenge? ParseChallenge(string value)
    {
        var sp = value.IndexOf(' ');
        var scheme = (sp < 0 ? value : value[..sp]).Trim().ToLowerInvariant();
        if (scheme is not ("digest" or "basic")) return null;
        var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (sp > 0)
        {
            foreach (Match m in ChallengeParam().Matches(value[(sp + 1)..]))
                dict[m.Groups["k"].Value] = m.Groups["q"].Success ? m.Groups["q"].Value : m.Groups["v"].Value;
        }
        return new AuthChallenge(scheme, dict);
    }

    internal static string BuildAuthorization(AuthChallenge c, string method, string uri, string user, string pass, string? cnonce = null)
    {
        if (c.Scheme == "basic")
            return "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(user + ":" + pass));
        var realm = c.Params.GetValueOrDefault("realm", "");
        var nonce = c.Params.GetValueOrDefault("nonce", "");
        var ha1 = Md5(user + ":" + realm + ":" + pass);
        var ha2 = Md5(method + ":" + uri);
        var qop = c.Params.TryGetValue("qop", out var q)
            && q.Split(',').Select(s => s.Trim()).Contains("auth") ? "auth" : null;
        var sb = new StringBuilder("Digest ");
        sb.Append("username=\"").Append(user).Append("\", realm=\"").Append(realm)
          .Append("\", nonce=\"").Append(nonce).Append("\", uri=\"").Append(uri).Append('"');
        if (qop is not null)
        {
            cnonce ??= Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
            const string nc = "00000001";
            var response = Md5(ha1 + ":" + nonce + ":" + nc + ":" + cnonce + ":" + qop + ":" + ha2);
            sb.Append(", response=\"").Append(response).Append("\", qop=").Append(qop)
              .Append(", nc=").Append(nc).Append(", cnonce=\"").Append(cnonce).Append('"');
        }
        else
        {
            sb.Append(", response=\"").Append(Md5(ha1 + ":" + nonce + ":" + ha2)).Append('"');
        }
        if (c.Params.TryGetValue("opaque", out var opaque)) sb.Append(", opaque=\"").Append(opaque).Append('"');
        if (c.Params.TryGetValue("algorithm", out var alg)) sb.Append(", algorithm=").Append(alg);
        return sb.ToString();
    }

    private static string Md5(string s) =>
#pragma warning disable CA5351 // RTSP Digest standarti MD5 talab qiladi
        Convert.ToHexString(MD5.HashData(Encoding.UTF8.GetBytes(s))).ToLowerInvariant();
#pragma warning restore CA5351

    [GeneratedRegex(@"^RTSP/\d\.\d\s+(?<code>\d{3})(?<reason>.*)$")]
    private static partial Regex StatusLine();

    [GeneratedRegex(@"^a=rtpmap:\d+\s+(?<codec>[A-Za-z0-9-]+)/", RegexOptions.IgnoreCase)]
    private static partial Regex RtpMap();

    [GeneratedRegex(@"(?<k>[A-Za-z0-9_-]+)\s*=\s*(?:""(?<q>[^""]*)""|(?<v>[^\s,]+))")]
    private static partial Regex ChallengeParam();
}
