using System.Net;
using System.Net.Sockets;
using System.Text;
using ClubPass.Core.Cameras;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Tests;

public class RtspProbeTests
{
    private const string Uri = "rtsp://10.0.0.5:554/Streaming/Channels/102";

    [Fact]
    public void digest_qopsiz_va_qop_auth()
    {
        var c = RtspProbe.ParseChallenge("Digest realm=\"IP Camera(12345)\", nonce=\"abc123\", stale=\"FALSE\"")!;
        var auth = RtspProbe.BuildAuthorization(c, "DESCRIBE", Uri, "admin", "cam12345");
        Assert.Contains("response=\"9c8f49463a702dbb708c692e645d463c\"", auth, StringComparison.Ordinal);
        Assert.StartsWith("Digest username=\"admin\", realm=\"IP Camera(12345)\"", auth, StringComparison.Ordinal);

        var q = RtspProbe.ParseChallenge("Digest realm=\"IP Camera(12345)\",nonce=\"abc123\",qop=\"auth,auth-int\"")!;
        var auth2 = RtspProbe.BuildAuthorization(q, "DESCRIBE", Uri, "admin", "cam12345", cnonce: "deadbeef");
        Assert.Contains("response=\"07bf7cf027058b89a227f1fb70f6364f\"", auth2, StringComparison.Ordinal);
        Assert.Contains("qop=auth, nc=00000001", auth2, StringComparison.Ordinal);
    }

    [Fact]
    public void digest_basicdan_ustun()
    {
        var headers = new[]
        {
            new KeyValuePair<string, string>("WWW-Authenticate", "Basic realm=\"x\""),
            new KeyValuePair<string, string>("www-authenticate", "Digest realm=\"x\", nonce=\"n\""),
        };
        Assert.Equal("digest", RtspProbe.PickChallenge(headers)!.Scheme);
        var basic = RtspProbe.BuildAuthorization(RtspProbe.ParseChallenge("Basic realm=\"x\"")!, "DESCRIBE", Uri, "a", "b:c");
        Assert.Equal("Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("a:b:c")), basic);
    }

    [Theory]
    [InlineData("m=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n", "H264")]
    [InlineData("m=audio 0 RTP/AVP 8\r\na=rtpmap:8 PCMA/8000\r\nm=video 0 RTP/AVP 98\r\na=rtpmap:98 H265/90000\r\n", "H265")]
    [InlineData("m=video 0 RTP/AVP 96\na=rtpmap:96 HEVC/90000\n", "H265")]
    [InlineData("m=video 0 RTP/AVP 26\r\n", "MJPEG")]
    [InlineData("m=audio 0 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\n", null)]
    public void sdp_video_formati(string sdp, string? codec) => Assert.Equal(codec, RtspProbe.VideoCodec(sdp));

    [Theory]
    [InlineData(404, "NOT_FOUND")]
    [InlineData(454, "NOT_FOUND")]
    [InlineData(400, "NOT_FOUND")]
    [InlineData(403, "AUTH_FAILED")]
    [InlineData(461, "ERROR")]
    public void javob_kodlari(int status, string error)
    {
        var r = RtspProbe.Interpret(new RtspProbe.RtspResponse(status, "X", [], ""), "/p");
        Assert.False(r.Ok);
        Assert.Equal(error, r.Error);
    }

    [Fact]
    public void status_qatori_rtsp_bolmasa_xato()
    {
        Assert.Equal(401, RtspProbe.ParseHead("RTSP/1.0 401 Unauthorized\r\nCSeq: 1").Status);
        Assert.ThrowsAny<Exception>(() => RtspProbe.ParseHead("HTTP/1.1 200 OK"));
    }

    private static async Task AcceptLoop(TcpListener l, bool closeAfter401, CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var client = await l.AcceptTcpClientAsync(ct);
                _ = Task.Run(() => ServeAsync(client, closeAfter401, ct), ct);
            }
        }
        catch (Exception e) when (e is OperationCanceledException or SocketException or ObjectDisposedException)
        {
        }
    }

    /// <summary>Ulanishdagi so'rovlarga javob; nonce ulanishga bog'liq (gortsplib kabi) yoki 401 dan keyin yopiladi</summary>
    private static async Task ServeAsync(TcpClient client, bool closeAfter401, CancellationToken ct)
    {
        using var _ = client;
        var stream = client.GetStream();
        var nonce = closeAfter401 ? "shared" : Guid.NewGuid().ToString("N");
        var buf = new byte[4096];
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var n = await stream.ReadAsync(buf, ct);
                if (n == 0) return;
                var req = Encoding.ASCII.GetString(buf, 0, n);
                var challenge = "Digest realm=\"cam\", nonce=\"" + nonce + "\", algorithm=\"MD5\"";
                string resp;
                var unauthorized = false;
                if (req.Contains("/missing", StringComparison.Ordinal))
                    resp = "RTSP/1.0 404 Not Found\r\nCSeq: 1\r\n\r\n";
                else if (!req.Contains("Authorization: Digest", StringComparison.Ordinal))
                {
                    resp = "RTSP/1.0 401 Unauthorized\r\nCSeq: 1\r\nWWW-Authenticate: " + challenge + "\r\n\r\n";
                    unauthorized = true;
                }
                else
                {
                    var uri = req.Split(' ')[1];
                    var expected = RtspProbe.BuildAuthorization(RtspProbe.ParseChallenge(challenge)!, "DESCRIBE", uri, "admin", "good");
                    if (!req.Contains(expected, StringComparison.Ordinal))
                    {
                        resp = "RTSP/1.0 401 Unauthorized\r\nCSeq: 2\r\nWWW-Authenticate: " + challenge + "\r\n\r\n";
                        unauthorized = true;
                    }
                    else
                    {
                        const string sdp = "v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n";
                        resp = "RTSP/1.0 200 OK\r\nCSeq: 2\r\nContent-Type: application/sdp\r\nContent-Length: " + sdp.Length + "\r\n\r\n" + sdp;
                    }
                }
                await stream.WriteAsync(Encoding.ASCII.GetBytes(resp), ct);
                if (unauthorized && closeAfter401) return;
            }
        }
        catch (Exception e) when (e is IOException or OperationCanceledException)
        {
        }
    }

    /// <summary>Soxta RTSP server: 401 Digest → to'g'ri parolga 200 + SDP</summary>
    [Fact]
    public async Task soxta_kamera_bilan_tekshiruv()
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        using var closing = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        closing.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var closingPort = ((IPEndPoint)closing.LocalEndpoint).Port;
        var server = Task.WhenAll(AcceptLoop(listener, false, cts.Token), AcceptLoop(closing, true, cts.Token));

        // Ikkala turdagi kamera: nonce ulanishga bog'liq va 401 dan keyin ulanishni yopuvchi
        foreach (var p in new[] { port, closingPort })
        {
            var r = await RtspProbe.ProbeAsync("127.0.0.1", p, "/a", "admin", "good", cts.Token);
            Assert.True(r.Ok, r.Message);
        }
        var ok = await RtspProbe.ProbePathsAsync("127.0.0.1", port, ["/missing", "/Streaming/Channels/102"], "admin", "good", cts.Token);
        Assert.True(ok.Ok, ok.Message);
        Assert.Equal("/Streaming/Channels/102", ok.Path);
        Assert.Equal("H264", ok.Codec);

        var bad = await RtspProbe.ProbeAsync("127.0.0.1", port, "/x", "admin", "wrong", cts.Token);
        Assert.Equal(CameraError.AuthFailed, bad.Error);
        var noCred = await RtspProbe.ProbeAsync("127.0.0.1", port, "/x", null, null, cts.Token);
        Assert.Equal(CameraError.AuthFailed, noCred.Error);

        listener.Stop();
        closing.Stop();
        await cts.CancelAsync();
        try { await server; } catch (Exception) { /* to'xtatildi */ }

        // Yopiq port — UNREACHABLE (parol/yo'l emas)
        var closed = await RtspProbe.ProbeAsync("127.0.0.1", port, "/x", null, null, CancellationToken.None);
        Assert.Equal(CameraError.Unreachable, closed.Error);
    }
}

public class CameraDiscoveryTests
{
    [Fact]
    public void onvif_javobidan_ip_nom_model()
    {
        const string xml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <env:Envelope xmlns:env="http://www.w3.org/2003/05/soap-envelope" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery">
              <env:Body><d:ProbeMatches><d:ProbeMatch>
                <d:Scopes>onvif://www.onvif.org/type/video_encoder onvif://www.onvif.org/name/HIKVISION%20DS-2CD1023 onvif://www.onvif.org/hardware/DS-2CD1023G0E-I</d:Scopes>
                <d:XAddrs>http://192.168.1.64/onvif/device_service http://[fe80::1]/onvif/device_service</d:XAddrs>
              </d:ProbeMatch></d:ProbeMatches></env:Body>
            </env:Envelope>
            """;
        var cam = CameraDiscovery.ParseProbeMatch(xml.Trim(), "192.168.1.64");
        Assert.Equal(new DiscoveredCamera("192.168.1.64", 80, "HIKVISION DS-2CD1023", "DS-2CD1023G0E-I"), cam);
        Assert.Null(CameraDiscovery.ParseProbeMatch("<x/>", "1.1.1.1"));
        Assert.Null(CameraDiscovery.ParseProbeMatch("not xml", "1.1.1.1"));
        Assert.Contains("NetworkVideoTransmitter", CameraDiscovery.ProbeMessage(Guid.Empty), StringComparison.Ordinal);
    }

    [Fact]
    public void sadp_javobidan_seriya_ip_mac()
    {
        const string xml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <ProbeMatch>
              <Uuid>11111111-2222-3333-4444-555555555555</Uuid>
              <Types>inquiry</Types>
              <DeviceType>139404</DeviceType>
              <DeviceDescription>CS-H6c-R100-8B4WF</DeviceDescription>
              <DeviceSN>CS-H6c-R100-8B4WF0120230101CCRRQ12345678</DeviceSN>
              <MAC>a4-d5-c2-11-22-33</MAC>
              <IPv4Address>192.168.1.37</IPv4Address>
            </ProbeMatch>
            """;
        var cam = CameraDiscovery.ParseSadpReply(xml.Trim(), "192.168.1.37");
        Assert.Equal(
            new DiscoveredCamera("192.168.1.37", null, "CS-H6c-R100-8B4WF", null, "CS-H6c-R100-8B4WF0120230101CCRRQ12345678", "a4-d5-c2-11-22-33"),
            cam);
        // O'z so'rovimiz (Probe) va buzuq javob — e'tiborsiz
        Assert.Null(CameraDiscovery.ParseSadpReply(CameraDiscovery.SadpProbeMessage(Guid.Empty), "192.168.1.5"));
        Assert.Null(CameraDiscovery.ParseSadpReply("not xml", "1.1.1.1"));
    }

    [Fact]
    public void onvif_va_sadp_birlashadi()
    {
        var merged = CameraDiscovery.Merge(
            [new DiscoveredCamera("192.168.1.37", 80, "EZVIZ", "H6c")],
            [new DiscoveredCamera("192.168.1.37", null, "CS-H6c", null, "SNQ12345678", "aa"), new DiscoveredCamera("192.168.1.40", null, "X", null, "SN2", null)],
            ["192.168.1.37"]);
        Assert.Equal(2, merged.Count);
        Assert.Equal(new DiscoveredCamera("192.168.1.37", 554, "EZVIZ", "H6c", "SNQ12345678", "aa"), merged[0]);
        Assert.Equal("SN2", merged[1].Serial);
    }
}

public class CameraRelayTests
{
    private static CameraStreamPayload P(string? user = "admin", string? pass = "p@ss:w/rd", bool transcode = false) =>
        new("0b6c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3", "192.168.1.64", 554, "/cam/realmonitor?channel=1&subtype=1",
            user, pass, "rtsp://relay:TOKEN@media.example.uz:8554/cam/0b6c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3", 60, transcode);

    [Fact]
    public void manba_manzilida_parol_kodlanadi()
    {
        Assert.Equal("rtsp://admin:p%40ss%3Aw%2Frd@192.168.1.64:554/cam/realmonitor?channel=1&subtype=1", FfmpegArgs.SourceUrl(P()));
        Assert.Equal("rtsp://192.168.1.64:554/cam/realmonitor?channel=1&subtype=1", FfmpegArgs.SourceUrl(P(user: null)));
    }

    [Fact]
    public void ffmpeg_argumentlari()
    {
        var copy = FfmpegArgs.Build(P(), transcode: false);
        Assert.Contains("copy", copy);
        Assert.DoesNotContain("libx264", copy);
        Assert.Equal(P().PublishUrl, copy[^1]);
        Assert.Contains("-an", copy); // ovoz uzatilmaydi
        var tr = FfmpegArgs.Build(P(), transcode: true);
        Assert.Contains("libx264", tr);
        Assert.Equal("tcp", tr[tr.ToList().IndexOf("-rtsp_transport") + 1]);
    }

    [Fact]
    public void ffmpeg_xatolari_va_parol_yashirish()
    {
        const string pub = "rtsp://relay:TOKEN@media.example.uz:8554/cam/x";
        Assert.Equal(CameraError.AuthFailed,
            FfmpegErrors.Classify(["[in#0 @ 0x1] Error opening input: rtsp://admin:secret@192.168.1.64:554/x: Server returned 401 Unauthorized (authorization failed)"], pub, 1).Code);
        Assert.Equal(CameraError.PublishFailed,
            FfmpegErrors.Classify(["[out#0/rtsp @ 0x2] Error opening output rtsp://relay:TOKEN@media.example.uz:8554/cam/x: Server returned 401 Unauthorized"], pub, 1).Code);
        Assert.Equal(CameraError.Unreachable,
            FfmpegErrors.Classify(["rtsp://192.168.1.64:554/x: Connection timed out"], pub, 1).Code);
        Assert.Equal(CameraError.NotFound,
            FfmpegErrors.Classify(["Server returned 404 Not Found"], pub, 1).Code);
        var other = FfmpegErrors.Classify(["boom rtsp://admin:secret@1.2.3.4/x"], pub, 1);
        Assert.Equal(CameraError.Error, other.Code);
        Assert.DoesNotContain("secret", other.Message, StringComparison.Ordinal);
        Assert.Contains("rtsp://***@1.2.3.4", other.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void ijara_uzaytirish_manba_bir_xil()
    {
        Assert.True(CameraRelay.SameTarget(P(), P() with { LeaseSec = 120 }));
        Assert.False(CameraRelay.SameTarget(P(), P(pass: "new")));
        Assert.False(CameraRelay.SameTarget(P(), P(transcode: true)));
    }

    [Fact]
    public async Task ffmpeg_yoq_bolsa_aniq_xato_va_ijara_tugagach_toxtaydi()
    {
        var statuses = new List<CameraStatusPayload>();
        var relay = new CameraRelay(
            Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance,
            s =>
            {
                lock (statuses) statuses.Add(s);
                return Task.CompletedTask;
            },
            ffmpegPath: () => null);
        relay.Start(P() with { LeaseSec = 10 });
        for (var i = 0; i < 40 && statuses.Count == 0; i++) await Task.Delay(50);
        lock (statuses)
        {
            Assert.Equal(CameraState.Error, statuses[0].State);
            Assert.Equal(CameraError.FfmpegMissing, statuses[0].Error);
        }
        relay.Stop(P().CameraId);
        for (var i = 0; i < 40 && relay.ActiveCount > 0; i++) await Task.Delay(50);
        Assert.Equal(0, relay.ActiveCount);
        relay.Shutdown();
    }
}
