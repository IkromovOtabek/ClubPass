using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Core.Tests;

public class AgentCoreTests
{
    private readonly FakeMonotonic _mono = new();
    private readonly FakeServer _server = new();
    private readonly AgentCore _core;
    private readonly List<AgentEffect> _effects = [];

    public AgentCoreTests()
    {
        _core = new AgentCore(FakeServer.AgentKey, _mono);
        _core.Effect += _effects.Add;
    }

    private void Wait(TimeSpan by)
    {
        _mono.Advance(by);
        _server.Now += by;
        _core.Tick();
    }

    [Fact]
    public void boshida_qulf_ulanganda_QR_korinadi()
    {
        Assert.Equal(ShellMode.Connecting, _core.View.Mode);
        _core.OnReady(FakeServer.Ready());
        _core.OnQrToken(new QrTokenPayload("tok", "https://t.me/bot/app?startapp=pc_tok", _server.Now));
        var v = _core.View;
        Assert.Equal(ShellMode.Locked, v.Mode);
        Assert.True(v.Connected);
        Assert.Equal(7, v.PcNumber);
        Assert.EndsWith("pc_tok", v.QrUrl, StringComparison.Ordinal);
    }

    [Fact]
    public void internetsiz_klub_belgisi_config_yangilanganda_ham_saqlanadi()
    {
        var ready = FakeServer.Ready();
        _core.OnReady(ready with { Config = ready.Config with { Offline = true } });
        Assert.True(_core.View.Offline);

        _core.OnConfig(new AgentConfigPayload(null, "aurora"));
        Assert.True(_core.View.Offline);
    }

    [Fact]
    public void internetsiz_klubda_eskirgan_QR_yashiriladi()
    {
        var ready = FakeServer.Ready();
        _core.OnReady(ready with { Config = ready.Config with { Offline = true } });
        _core.OnQrToken(new QrTokenPayload("a", "https://t.me/bot/app?startapp=pc_a", _server.Now.AddSeconds(30)));
        _core.OnServerTime(_server.Now.AddSeconds(20));
        _core.Tick();
        Assert.NotNull(_core.View.QrUrl);
        _core.OnServerTime(_server.Now.AddSeconds(31));
        _core.Tick();
        Assert.Null(_core.View.QrUrl);
    }

    [Fact]
    public void sessiyada_kelgan_QR_ekranni_ozgartirmaydi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnQrToken(new QrTokenPayload("a", "https://t.me/bot/app?startapp=pc_a", _server.Now));
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(5), balance: 1_500, perMinute: 100));
        var views = new List<ShellView>();
        _core.ViewChanged += views.Add;

        _core.OnQrToken(new QrTokenPayload("b", "https://t.me/bot/app?startapp=pc_b", _server.Now));

        Assert.Empty(views);
        Assert.Equal(ShellMode.InSession, _core.View.Mode);
        Assert.Null(_core.View.QrUrl);
    }

    [Fact]
    public void sessiya_ochadi_tick_uzaytiradi_end_qulflaydi_va_oyinlarni_yopadi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(1), balance: 1_500, perMinute: 100));
        var v = _core.View;
        Assert.Equal(ShellMode.InSession, v.Mode);
        Assert.Equal(60, v.PaidSecondsLeft);
        Assert.Equal(16, v.MinutesLeft); // 1500/100 + 1 daqiqa to'langan
        Assert.Null(v.QrUrl);

        Wait(TimeSpan.FromSeconds(55));
        _core.OnSessionTick(_server.Tick(_server.Now + TimeSpan.FromSeconds(65), 1_400));
        Wait(TimeSpan.FromSeconds(30));
        Assert.Equal(ShellMode.InSession, _core.View.Mode);
        Assert.Equal(1_400, _core.View.BalanceTiyin);

        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.UserRequest));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Equal(EndReason.UserRequest, _core.View.LastEndReason);
        Assert.Equal([AgentEffect.SessionEnded], _effects);
    }

    [Fact]
    public void aloqa_uzilsa_paidUntilgacha_ishlaydi_keyin_qulflanadi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromSeconds(90)));
        _core.OnConnectionLost();
        Wait(TimeSpan.FromSeconds(89));
        Assert.Equal(ShellMode.InSession, _core.View.Mode);
        Assert.False(_core.View.Connected);

        Wait(TimeSpan.FromSeconds(1));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Equal(EndReason.PaidTimeOver, _core.View.LastEndReason);
        Assert.Equal([AgentEffect.SessionEnded], _effects);
    }

    [Fact]
    public void kech_kelgan_tick_lokal_yopilgan_sessiyani_tiklaydi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromSeconds(60), balance: 1_500, perMinute: 100));
        Wait(TimeSpan.FromSeconds(61));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Equal(EndReason.PaidTimeOver, _core.View.LastEndReason);
        Assert.Empty(_effects);

        // Server kechikib uzaytirdi (imzo to'g'ri, paidUntil oldinda) — sessiya qayta ochiladi
        _core.OnSessionTick(_server.Tick(_server.Now + TimeSpan.FromSeconds(60), 1_400));
        var v = _core.View;
        Assert.Equal(ShellMode.InSession, v.Mode);
        Assert.Equal(FakeServer.SessionId, v.SessionId);
        Assert.Equal(1_400, v.BalanceTiyin);
        Assert.Null(v.LastEndReason);
        Wait(TimeSpan.FromSeconds(15));
        Assert.Empty(_effects);
    }

    [Fact]
    public void sessiya_uzaymasa_imtiyozli_vaqtdan_keyin_yoki_server_yopganda_tozalanadi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromSeconds(60)));
        Wait(TimeSpan.FromSeconds(60));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Wait(TimeSpan.FromSeconds(14));
        Assert.Empty(_effects);
        Wait(TimeSpan.FromSeconds(1));
        Assert.Equal([AgentEffect.SessionEnded], _effects);
        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.NoBalance));
        Assert.Equal([AgentEffect.SessionEnded], _effects);

        _effects.Clear();
        _core.OnSessionStart(_server.Start(TimeSpan.FromSeconds(60)));
        Wait(TimeSpan.FromSeconds(60));
        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.NoBalance));
        Assert.Equal([AgentEffect.SessionEnded], _effects);
    }

    [Fact]
    public void kech_tick_otgan_paidUntil_yoki_soxta_imzo_bilan_tiklamaydi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromSeconds(60)));
        Wait(TimeSpan.FromSeconds(61));

        _core.OnSessionTick(_server.Tick(_server.Now - TimeSpan.FromSeconds(1), 1));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        var forged = _server.Tick(_server.Now + TimeSpan.FromHours(1), 1) with { Signature = new string('c', 64) };
        _core.OnSessionTick(forged);
        Assert.Equal(ShellMode.Locked, _core.View.Mode);

        // Server sessiyani yopgan bo'lsa — keyingi tick ham tiklamaydi
        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.NoBalance));
        _core.OnSessionTick(_server.Tick(_server.Now + TimeSpan.FromSeconds(60), 1));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
    }

    [Fact]
    public void imzosi_notogri_sessiya_ochmaydi_va_uzaytirmaydi()
    {
        _core.OnReady(FakeServer.Ready());
        var forged = _server.Start(TimeSpan.FromHours(5)) with { Signature = new string('a', 64) };
        _core.OnSessionStart(forged);
        Assert.Equal(ShellMode.Locked, _core.View.Mode);

        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(1)));
        var forgedTick = _server.Tick(_server.Now + TimeSpan.FromHours(5), 1) with { Signature = new string('b', 64) };
        _core.OnSessionTick(forgedTick);
        Wait(TimeSpan.FromMinutes(1));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
    }

    [Fact]
    public void kompyuter_soatini_ozgartirish_vaqtni_uzaytirmaydi()
    {
        // ServerClock tizim soatini umuman ishlatmaydi: faqat server vaqti + monoton soat
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(1)));
        _mono.Advance(TimeSpan.FromMinutes(1));
        _core.Tick();
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
    }

    [Fact]
    public void qayta_ulanganda_server_sessiyani_bilmasa_lokal_ochiq_holat_yopiladi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(10)));
        _core.OnConnectionLost();
        _core.OnReady(FakeServer.Ready(PcStatus.Idle));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);

        // IN_USE bo'lsa — session.start (resync) kutiladi, ochiq qoladi
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(10)));
        _core.OnReady(FakeServer.Ready(PcStatus.InUse));
        Assert.Equal(ShellMode.InSession, _core.View.Mode);
    }

    [Fact]
    public void admin_unlock_lock_va_texnik_xizmat()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnPcUnlock();
        Assert.Equal(ShellMode.AdminUnlocked, _core.View.Mode);

        _core.OnPcLock(new PcLockPayload(Maintenance: false));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Equal([AgentEffect.SessionEnded], _effects);

        _core.OnPcLock(new PcLockPayload(Maintenance: true));
        Assert.Equal(ShellMode.Maintenance, _core.View.Mode);

        // Qayta ulanganda ham server MAINTENANCE deydi
        _core.OnReady(FakeServer.Ready(PcStatus.Maintenance));
        Assert.Equal(ShellMode.Maintenance, _core.View.Mode);
        _core.OnReady(FakeServer.Ready(PcStatus.Idle));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
    }

    [Fact]
    public void admin_lock_faol_sessiyani_yopadi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(10)));
        _core.OnPcLock(new PcLockPayload(Maintenance: false));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Null(_core.View.SessionId);
        Assert.Null(_core.SessionToEnd());
    }

    [Fact]
    public void texnik_rejim_PIN_bilan_ochiladi_va_chiqishda_qulflanadi()
    {
        var pin = new AgentPin(
            "00112233445566778899aabbccddeeff",
            1000,
            "5619120ab4097633a12f0cebc2817c743ed11fc69594f073b2ad47239f59c827");
        _core.OnReady(FakeServer.Ready());
        Assert.Equal(Security.PinCheckResult.NotConfigured, _core.EnterTechMode("4821"));

        _core.OnConfig(new AgentConfigPayload(pin));
        Assert.True(_core.View.PinConfigured);
        Assert.Equal(Security.PinCheckResult.Wrong, _core.EnterTechMode("1111"));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);

        Assert.Equal(Security.PinCheckResult.Ok, _core.EnterTechMode("4821"));
        Assert.Equal(ShellMode.TechMode, _core.View.Mode);

        // Texnik rejimda ham server qulflay oladi
        _core.ExitTechMode();
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Equal([AgentEffect.SessionEnded], _effects);
    }

    [Fact]
    public void reboot_effekt_beradi_va_view_ozgarishi_xabar_qilinadi()
    {
        var views = new List<ShellView>();
        _core.ViewChanged += views.Add;
        _core.OnReady(FakeServer.Ready());
        _core.Tick(); // o'zgarish yo'q — xabar yo'q
        _core.OnPcReboot();
        Assert.Single(views);
        Assert.Equal([AgentEffect.Reboot], _effects);
    }

    [Fact]
    public void naqd_sessiya_hamyonsiz_foydalanilgan_vaqt_va_summa_korinadi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.StartCash(perMinute: 100));
        var v = _core.View;
        Assert.Equal(ShellMode.InSession, v.Mode);
        Assert.Equal(PayMode.Cash, v.PayMode);
        Assert.Null(v.BalanceTiyin);
        Assert.Null(v.MinutesLeft); // "Chiqish"gacha
        Assert.Equal(100, v.TotalChargedTiyin);

        Wait(TimeSpan.FromSeconds(55));
        _core.OnSessionTick(_server.Tick(_server.Now + TimeSpan.FromSeconds(65), 0, totalCharged: 200));
        Wait(TimeSpan.FromSeconds(10));
        Assert.Equal(65, _core.View.UsedSeconds);
        Assert.Equal(200, _core.View.TotalChargedTiyin);
        Assert.Null(_core.View.BalanceTiyin);
    }

    [Fact]
    public void pauza_qulflaydi_lekin_admin_yopdi_demaydi_va_davomida_ochiladi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.StartCash(prepaidMinutes: 30));
        Assert.Equal(ShellMode.InSession, _core.View.Mode);

        _core.OnPcLock(new PcLockPayload(Maintenance: false, Paused: true));
        Assert.Equal(ShellMode.Paused, _core.View.Mode);
        Assert.True(_core.View.IsLocked);
        Assert.Null(_core.View.LastEndReason);
        Assert.Equal(FakeServer.SessionId, _core.View.SessionId);
        Assert.Null(_core.SessionToEnd());
        Wait(TimeSpan.FromMinutes(1));
        _core.OnSessionTick(_server.Tick(_server.Now + TimeSpan.FromMinutes(1), 0));
        _core.OnReady(FakeServer.Ready(PcStatus.InUse));
        Assert.Equal(ShellMode.Paused, _core.View.Mode);
        Assert.Empty(_effects);

        // Davom ettirish — server session.start qayta yuboradi
        _core.OnSessionStart(_server.StartCash(prepaidMinutes: 30));
        Assert.Equal(ShellMode.InSession, _core.View.Mode);

        // Oddiy lock — yana "admin yopdi"
        _core.OnPcLock(new PcLockPayload(Maintenance: false));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Equal(EndReason.Admin, _core.View.LastEndReason);
        Assert.Equal([AgentEffect.SessionEnded], _effects);
    }

    [Fact]
    public void pauzadagi_sessiya_tugasa_tozalanadi_lekin_yangi_sessiyaga_tegilmaydi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(5)));
        _core.OnPcLock(new PcLockPayload(Maintenance: false, Paused: true));
        _core.CleanupIfLocked(() => Assert.Fail("Pauzadagi sessiyani tozalab bo'lmaydi"));
        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.Admin));
        Assert.Equal(ShellMode.Locked, _core.View.Mode);
        Assert.Equal([AgentEffect.SessionEnded], _effects);

        var cleaned = false;
        _core.CleanupIfLocked(() => cleaned = true);
        Assert.True(cleaned);
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(5)));
        _core.CleanupIfLocked(() => Assert.Fail("Boshlangan sessiyani tozalab bo'lmaydi"));
    }

    [Fact]
    public void naqd_oldindan_tolangan_vaqtdan_qolgani_hisoblanadi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.StartCash(prepaidMinutes: 30));
        Wait(TimeSpan.FromSeconds(30));
        Assert.Equal(29, _core.View.MinutesLeft);
        Assert.Equal(30 * 60 - 30, _core.View.SecondsLeft); // panel soniyagacha sanaydi (29:30, "29:00" emas)
    }

    [Fact]
    public void buyurtmalar_faqat_joriy_sessiyaniki_va_sessiya_tugasa_tozalanadi()
    {
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(5)));
        _core.OnOrderUpdated(FakeServer.Order("o1", "NEW", minute: 1));
        _core.OnOrderUpdated(FakeServer.Order("o2", "NEW", minute: 2));
        _core.OnOrderUpdated(FakeServer.Order("o1", "DELIVERED", minute: 1));
        _core.OnOrderUpdated(FakeServer.Order("x", "NEW", sessionId: "boshqa"));
        Assert.Equal(["o2", "o1"], _core.View.Orders.Select(o => o.Id));
        Assert.Equal("DELIVERED", _core.View.Orders[1].Status);

        // Qayta ulanish (resync) buyurtmalarni o'chirmaydi
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(5)));
        Assert.Equal(2, _core.View.Orders.Count);

        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.UserRequest));
        Assert.Empty(_core.View.Orders);
    }
}
