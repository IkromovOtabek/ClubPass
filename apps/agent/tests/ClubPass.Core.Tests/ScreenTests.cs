using ClubPass.Core.Protocol;
using ClubPass.Core.Screen;
using Microsoft.Extensions.Logging.Abstractions;

namespace ClubPass.Core.Tests;

public class ScreenTests
{
    private static PcScreenStreamPayload Payload(bool control = false, string url = "rtsp://relay:tok@media.example:8554/scr/1") =>
        new(url, 30, 15, 1600, control);

    [Fact]
    public void ffmpeg_argumentlari_windows_gdigrab_va_rtsp()
    {
        var args = ScreenArgs.Build(Payload(), windows: true);
        var joined = string.Join(' ', args);
        Assert.Contains("-f gdigrab -framerate 15 -draw_mouse 1 -i desktop", joined, StringComparison.Ordinal);
        Assert.Contains("scale='trunc(min(1600,iw)/2)*2':-2", joined, StringComparison.Ordinal);
        Assert.Contains("-tune zerolatency", joined, StringComparison.Ordinal);
        Assert.Equal("rtsp://relay:tok@media.example:8554/scr/1", args[^1]);
        Assert.Equal("-g", args[args.ToList().IndexOf("30") - 1]);
    }

    [Theory]
    [InlineData("rtsp://relay:t@h:8554/scr/1", 15, 1600, true)]
    [InlineData("file:///C:/x.mp4", 15, 1600, false)]
    [InlineData("http://h/scr/1", 15, 1600, false)]
    [InlineData("rtsp://h/scr/1", 0, 1600, false)]
    [InlineData("rtsp://h/scr/1", 15, 10000, false)]
    public void faqat_rtsp_va_chegaralar(string url, int fps, int maxWidth, bool ok) =>
        Assert.Equal(ok, ScreenStreamer.IsValid(new PcScreenStreamPayload(url, 30, fps, maxWidth, false)));

    [Fact]
    public void boshqaruv_faqat_control_va_ijara_ichida()
    {
        var now = new DateTime(2026, 12, 13, 12, 0, 0, DateTimeKind.Utc);
        var states = new List<(bool, bool)>();
        // ffmpeg yo'q — oqim urinadi va xato beradi, lekin ijara holati mustaqil
        using var s = new ScreenStreamer(NullLogger.Instance, _ => Task.CompletedTask, () => null, () => now);
        s.StateChanged += (a, c) => states.Add((a, c));

        s.Start(Payload(control: false));
        Assert.True(s.Active);
        Assert.False(s.ControlAllowed);

        s.Start(Payload(control: true));
        Assert.True(s.ControlAllowed);

        now = now.AddSeconds(31); // ijara tugadi (30 s)
        Assert.False(s.ControlAllowed);
        Assert.False(s.Active);

        s.Start(Payload(control: true));
        Assert.True(s.ControlAllowed);
        s.Stop();
        Assert.False(s.ControlAllowed);
        Assert.Equal((true, false), states[0]);
        Assert.Contains((true, true), states);
        Assert.Equal((false, false), states[^1]);
    }

    [Fact]
    public void noto_g_ri_buyruq_e_tiborsiz()
    {
        using var s = new ScreenStreamer(NullLogger.Instance, _ => Task.CompletedTask, () => null);
        s.Start(Payload(control: true, url: "file:///etc/passwd"));
        Assert.False(s.Active);
        Assert.False(s.ControlAllowed);
    }

    [Theory]
    [InlineData("KeyA", 0x41, false)]
    [InlineData("Digit0", 0x30, false)]
    [InlineData("Numpad5", 0x65, false)]
    [InlineData("F12", 0x7B, false)]
    [InlineData("Enter", 0x0D, false)]
    [InlineData("NumpadEnter", 0x0D, true)]
    [InlineData("ArrowLeft", 0x25, true)]
    [InlineData("ControlRight", 0xA3, true)]
    [InlineData("MetaLeft", 0x5B, true)]
    [InlineData("Quote", 0xDE, false)]
    public void klaviatura_kodlari(string code, int vk, bool extended)
    {
        var k = KeyMap.Find(code);
        Assert.NotNull(k);
        Assert.Equal(vk, k.Value.Vk);
        Assert.Equal(extended, k.Value.Extended);
    }

    [Fact]
    public void noma_lum_kod_null() => Assert.Null(KeyMap.Find("Fn"));
}

public class GameFocusTests
{
    private static readonly GameFocus.Bounds Monitor = new(0, 0, 1920, 1080);

    [Fact]
    public void monitorni_qoplagan_begona_oyna_oyin() =>
        Assert.True(GameFocus.IsFullscreenGame(true, "Valve001", new(0, 0, 1920, 1080), Monitor, false));

    [Fact]
    public void ramkali_oyna_monitordan_chiqib_turgan_ham_oyin() =>
        Assert.True(GameFocus.IsFullscreenGame(true, "UnityWndClass", new(-8, -8, 1928, 1088), Monitor, false));

    [Fact]
    public void oddiy_oyna_oyin_emas() =>
        Assert.False(GameFocus.IsFullscreenGame(true, "Notepad", new(100, 100, 900, 700), Monitor, false));

    [Fact]
    public void d3d_toliq_ekran_oynasi_kichik_bolsa_ham_oyin() =>
        Assert.True(GameFocus.IsFullscreenGame(true, "Valve001", new(0, 0, 800, 600), Monitor, true));

    [Fact]
    public void clubpass_oynasi_va_ish_stoli_hisoblanmaydi()
    {
        Assert.False(GameFocus.IsFullscreenGame(false, "HwndWrapper", new(0, 0, 1920, 1080), Monitor, true));
        Assert.False(GameFocus.IsFullscreenGame(true, "Progman", new(0, 0, 1920, 1080), Monitor, false));
        Assert.False(GameFocus.IsFullscreenGame(true, "WorkerW", new(0, 0, 1920, 1080), Monitor, true));
    }
}
