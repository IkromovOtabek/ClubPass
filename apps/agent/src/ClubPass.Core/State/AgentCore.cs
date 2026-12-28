using ClubPass.Core.Processes;
using ClubPass.Core.Protocol;
using ClubPass.Core.Security;
using ClubPass.Core.Time;

namespace ClubPass.Core.State;

/// <summary>Holat mashinasi tashqi dunyoga beradigan buyruqlar.</summary>
public enum AgentEffect
{
    /// <summary>Sessiya (yoki sessiyasiz ochiq rejim) tugadi — o'yin jarayonlarini yopish</summary>
    SessionEnded,

    /// <summary>Kompyuterni qayta yuklash</summary>
    Reboot,

    /// <summary>Kompyuterni o'chirish (admin buyrug'i)</summary>
    Shutdown,
}

/// <summary>
/// Agent holati (platformadan mustaqil, to'liq test qilinadi). Server hodisalari, aloqa holati va
/// har soniyalik <see cref="Tick"/> bu yerga keladi; natija — <see cref="View"/> va effektlar.
///
/// Xavfsizlik qoidalari:
/// - ochiq rejim faqat server imzolagan paidUntil'gacha (imzo noto'g'ri bo'lsa e'tiborsiz);
/// - vaqt kompyuter soatidan emas, server vaqti + monoton soatdan;
/// - aloqa uzilsa sessiya paidUntil'gacha davom etadi, keyin qulf.
/// </summary>
public sealed class AgentCore
{
    private readonly object _gate = new();
    private readonly PaidUntilSignature _signature;
    private readonly ServerClock _clock;
    private readonly AdminPinVerifier _pin;

    private ShellView _view = new();
    private AgentReadyPayload? _pc;
    private AgentPin? _adminPin;
    private bool _maintenance;
    private bool _paused;
    private DateTimeOffset? _paidUntil;
    private DateTimeOffset? _startedAt;
    private DateTimeOffset? _qrExpiresAt;
    private static readonly TimeSpan LeaseRenewalGrace = TimeSpan.FromSeconds(15);
    /// <summary>
    /// paidUntil o'tgani uchun lokal yopilgan sessiya: server kechikib (uzilish, kech tick) imzolangan
    /// yangi paidUntil yuborsa, sessiya shu nusxadan tiklanadi — aks holda PC qulf, pul esa yechilaverardi.
    /// </summary>
    private ExpiredSession? _expired;

    private sealed record ExpiredSession(
        string SessionId,
        DateTimeOffset? StartedAt,
        string? PayMode,
        long? BalanceTiyin,
        long? PricePerMinuteTiyin,
        long? TotalChargedTiyin,
        int? PrepaidMinutes,
        long? PrepaidAmountTiyin,
        DateTimeOffset? CleanupAfter);

    /// <summary>Texnik rejimdan chiqqanda qaytiladigan rejim aniqlanadi (sessiya/maintenance bo'yicha)</summary>
    private bool _techMode;

    private bool _adminUnlocked;

    private ChatView _chat = ChatView.Empty;

    /// <summary>Taqiqlangan dasturlar (normallashgan nomlar) — xizmat foydalanuvchi sessiyasida yopadi</summary>
    private IReadOnlySet<string> _blockedApps = new HashSet<string>();

    /// <summary>Xavfsizlik siyosati (server yubormaguncha — oxirgi saqlangan yoki standart)</summary>
    private PcSecurityPolicy _security = PcSecurityPolicy.Default;
    private PcSecurityPolicy? _pendingSecurity;

    /// <summary>Suhbat tabi ochiq — kelgan javob o'qilgan hisoblanadi</summary>
    private bool _chatOpen;

    public AgentCore(string agentKey, IMonotonicClock monotonic)
    {
        _signature = new PaidUntilSignature(agentKey);
        _clock = new ServerClock(monotonic);
        _pin = new AdminPinVerifier(monotonic);
    }

    public event Action<ShellView>? ViewChanged;
    public event Action<AgentEffect>? Effect;

    /// <summary>Server shu tarmoqdagi boshqa PC'ni uyg'otishni so'radi (MAC)</summary>
    public event Action<string>? WakeRequested;

    /// <summary>Suhbat o'zgardi (xabar keldi, tarix yuklandi, sessiya almashdi)</summary>
    public event Action<ChatView>? ChatChanged;

    /// <summary>Admin jarayonni yopishni so'radi (normallashgan nom)</summary>
    public event Action<string>? KillProcessRequested;

    /// <summary>Admin ekran rasmini so'radi (requestId)</summary>
    public event Action<string>? ScreenshotRequested;

    public IReadOnlySet<string> BlockedApps
    {
        get
        {
            lock (_gate) return _blockedApps;
        }
    }

    public PcSecurityPolicy Security
    {
        get
        {
            lock (_gate) return _security;
        }
    }

    /// <summary>Server yangi xavfsizlik siyosatini yubordi (avvalgisidan farqli) — xizmat qo'llaydi va saqlaydi</summary>
    public event Action<PcSecurityPolicy>? SecurityChanged;

    /// <summary>Ishga tushishda: oxirgi saqlangan siyosat (server bilan aloqa bo'lmasa ham himoya turadi)</summary>
    public void RestoreSecurity(PcSecurityPolicy policy)
    {
        ArgumentNullException.ThrowIfNull(policy);
        lock (_gate) _security = policy;
    }

    public ChatView Chat
    {
        get
        {
            lock (_gate) return _chat;
        }
    }

    public ShellView View
    {
        get
        {
            lock (_gate) return _view;
        }
    }

    public ServerClock Clock => _clock;

    // ------------------------------------------------------------ Aloqa

    public void OnConnectionLost() => Mutate(() => _view = _view with { Connected = false });

    /// <summary>Qobiq server manzilini biladi (fon rasmi, QR, tezlik o'lchovi)</summary>
    public void SetServerUrl(string serverUrl) =>
        Mutate(() => _view = _view with { ServerUrl = serverUrl.TrimEnd('/') });

    public void OnReady(AgentReadyPayload p) => Mutate(() =>
    {
        _pc = p;
        _adminPin = p.Config.AdminPin;
        SetBlockedApps(p.Config.BlockedApps);
        SetSecurity(p.Config.PcSecurity);
        _maintenance = p.Status == PcStatus.Maintenance;
        // Server biladi: sessiya yo'q bo'lsa — lokal ochiq holat ham yopiladi (IN_USE'da session.start keladi)
        if (p.Status != PcStatus.InUse)
        {
            if (_view.SessionId is not null || _paused || _expired is not null) CloseSessionLocally(null);
            _expired = null;
        }
        if (p.Status != PcStatus.Maintenance) _adminUnlocked = false;
        _view = _view with
        {
            Connected = true,
            PcNumber = p.Number,
            ClubName = p.ClubName,
            ZoneName = p.ZoneName,
            PinConfigured = _adminPin is not null,
            Offline = p.Config.Offline == true,
            Background = p.Config.Background,
            Theme = p.Config.Theme,
            ThemeOptions = PcThemeOptions.From(p.Config.ThemeOptions),
        };
        Recompute();
    });

    public void OnConfig(AgentConfigPayload p) => Mutate(() =>
    {
        _adminPin = p.AdminPin;
        SetBlockedApps(p.BlockedApps);
        SetSecurity(p.PcSecurity);
        _view = _view with
        {
            PinConfigured = _adminPin is not null,
            Background = p.Background,
            Theme = p.Theme,
            ThemeOptions = PcThemeOptions.From(p.ThemeOptions),
        };
    });

    /// <summary>QR faqat bo'sh qulf ekrani uchun: sessiya yoki pauza paytida kelgani (server poygasi)
    /// e'tiborsiz — ekran QR'ga qaytmaydi, o'yin ustida keraksiz render ham bo'lmaydi.</summary>
    public void OnQrToken(QrTokenPayload p) => Mutate(() =>
    {
        if (_view.SessionId is not null || _paused) return;
        _qrExpiresAt = p.ExpiresAt;
        if (_view.QrUrl == p.Url) return;
        _view = _view with { QrUrl = p.Url };
    });

    // ------------------------------------------------------------ Sessiya

    public void OnSessionStart(SessionStartPayload p) => Mutate(() =>
    {
        _clock.Sync(p.ServerTime);
        if (!Verify(p.SessionId, p.PaidUntil, p.Signature)) return;
        _expired = null;
        _paidUntil = p.PaidUntil;
        _startedAt = p.StartedAt;
        _adminUnlocked = false;
        _paused = false;
        var cash = p.PayMode == PayMode.Cash;
        var sameSession = _view.SessionId == p.SessionId;
        // Yangi mijoz oldingisining suhbatini ko'rmasin (tab ochilganda tarix serverdan olinadi)
        if (!sameSession) ResetChat();
        _view = _view with
        {
            SessionId = p.SessionId,
            PayMode = p.PayMode,
            BalanceTiyin = cash ? null : Money.ParseTiyin(p.Balance),
            PricePerMinuteTiyin = Money.ParseTiyin(p.PricePerMinute),
            TotalChargedTiyin = Money.ParseTiyin(p.TotalCharged),
            PrepaidMinutes = p.PrepaidMinutes,
            PrepaidAmountTiyin = p.PrepaidAmount is { } amount ? Money.ParseTiyin(amount) : null,
            WarningMinutesLeft = sameSession ? _view.WarningMinutesLeft : null,
            Orders = sameSession ? _view.Orders : [],
            LastEndReason = null,
            QrUrl = null,
        };
        Recompute();
    });

    public void OnSessionTick(SessionTickPayload p) => Mutate(() =>
    {
        _clock.Sync(p.ServerTime);
        if (_paused) return;
        if (_view.SessionId is null && _expired is { } exp && exp.SessionId == p.SessionId) RestoreExpired(p);
        if (p.SessionId != _view.SessionId || !Verify(p.SessionId, p.PaidUntil, p.Signature)) return;
        _paidUntil = p.PaidUntil;
        _view = _view with
        {
            BalanceTiyin = _view.PayMode == PayMode.Cash ? null : Money.ParseTiyin(p.Balance),
            TotalChargedTiyin = Money.ParseTiyin(p.TotalCharged),
            // Tarif sessiya o'rtasida almashsa (kunduzgi ↔ tungi) — qolgan vaqt yangi narxdan
            PricePerMinuteTiyin = p.PricePerMinute is { } price ? Money.ParseTiyin(price) : _view.PricePerMinuteTiyin,
        };
        Recompute();
    });

    public void OnSessionWarning(SessionWarningPayload p) => Mutate(() =>
    {
        if (p.SessionId != _view.SessionId) return;
        _view = _view with
        {
            WarningMinutesLeft = p.MinutesLeft,
            BalanceTiyin = Money.ParseTiyin(p.Balance),
        };
    });

    public void OnSessionEnd(SessionEndPayload p) => Mutate(() =>
    {
        var currentId = _view.SessionId ?? _expired?.SessionId;
        if (currentId is not null && p.SessionId != currentId) return;
        CloseSessionLocally(p.Reason);
        _expired = null;
        Recompute();
    });

    /// <summary>Buyurtma yaratildi yoki holati o'zgardi (faqat joriy sessiyaniki ko'rsatiladi)</summary>
    public void OnOrderUpdated(OrderView order) => Mutate(() =>
    {
        if (order.SessionId is null || order.SessionId != _view.SessionId) return;
        var list = _view.Orders.Where(o => o.Id != order.Id).Append(order)
            .OrderByDescending(o => o.CreatedAt)
            .ToList();
        _view = _view with { Orders = list };
    });

    // ------------------------------------------------------------ Suhbat

    /// <summary>`chat.history` yoki `chat.send` javobi: to'liq tarix (o'qilgan)</summary>
    public void OnChatHistory(IReadOnlyList<ChatMessageView> messages)
    {
        ArgumentNullException.ThrowIfNull(messages);
        Mutate(() => _chat = new ChatView { Messages = Trim(messages.OrderBy(m => m.CreatedAt)), Unread = 0 });
    }

    /// <summary>`chat.message`: xodim javobi. Tab yopiq bo'lsa o'qilmaganlar ortadi.</summary>
    public void OnChatMessage(ChatMessageView message)
    {
        ArgumentNullException.ThrowIfNull(message);
        Mutate(() =>
        {
            if (_chat.Messages.Any(m => m.Id == message.Id)) return;
            var unread = _chatOpen || message.Sender != ChatSender.Staff ? _chat.Unread : _chat.Unread + 1;
            _chat = new ChatView { Messages = Trim(_chat.Messages.Append(message)), Unread = unread };
        });
    }

    /// <summary>Suhbat tabi ochildi/yopildi; ochilganda o'qilmaganlar nolga tushadi</summary>
    public void SetChatOpen(bool open) => Mutate(() =>
    {
        _chatOpen = open;
        if (open && _chat.Unread != 0) _chat = _chat with { Unread = 0 };
    });

    private static List<ChatMessageView> Trim(IEnumerable<ChatMessageView> messages)
    {
        var list = messages.ToList();
        return list.Count > ChatView.MaxMessages ? list.GetRange(list.Count - ChatView.MaxMessages, ChatView.MaxMessages) : list;
    }

    private void ResetChat()
    {
        _chatOpen = false;
        _chat = ChatView.Empty;
    }

    /// <summary>Heartbeat javobidagi server vaqti</summary>
    public void OnServerTime(DateTimeOffset serverTime) => Mutate(() => _clock.Sync(serverTime));

    // ------------------------------------------------------------ Admin buyruqlari

    public void OnPcLock(PcLockPayload p) => Mutate(() =>
    {
        _maintenance = p.Maintenance;
        _techMode = false;
        if (p.Paused == true)
        {
            _paused = true;
            _view = _view with { LastEndReason = null };
        }
        else
        {
            if (_view.SessionId is not null || _adminUnlocked || _paused || _expired is not null)
                CloseSessionLocally(EndReason.Admin);
            _expired = null;
        }
        _adminUnlocked = false;
        Recompute();
    });

    public void OnPcUnlock() => Mutate(() =>
    {
        _adminUnlocked = true;
        _paused = false;
        _maintenance = true; // server PC'ni MAINTENANCE qiladi
        Recompute();
    });

    public void OnPcReboot() => Effect?.Invoke(AgentEffect.Reboot);

    public void OnPcShutdown() => Effect?.Invoke(AgentEffect.Shutdown);

    public void OnPcWake(PcWakePayload p)
    {
        ArgumentNullException.ThrowIfNull(p);
        WakeRequested?.Invoke(p.Mac);
    }

    public void OnPcKillProcess(PcKillProcessPayload p)
    {
        ArgumentNullException.ThrowIfNull(p);
        var name = AppPolicy.Normalize(p.Exe);
        if (name.Length > 0) KillProcessRequested?.Invoke(name);
    }

    public void OnPcScreenshot(PcScreenshotPayload p)
    {
        ArgumentNullException.ThrowIfNull(p);
        if (!string.IsNullOrWhiteSpace(p.RequestId)) ScreenshotRequested?.Invoke(p.RequestId);
    }

    /// <summary>null — server bu maydonni yubormadi (boshqa sozlama o'zgardi): ro'yxat o'zgarmaydi</summary>
    private void SetBlockedApps(IReadOnlyList<string>? names)
    {
        if (names is null) return;
        _blockedApps = names.Select(AppPolicy.Normalize).Where(n => n.Length > 0).ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>null — server yubormadi: siyosat o'zgarmaydi. Hodisa Mutate oxirida, lock'dan tashqarida.</summary>
    private void SetSecurity(PcSecurityPolicy? policy)
    {
        if (policy is null) return;
        var normalized = policy with
        {
            AllowedApps = (policy.AllowedApps ?? []).Select(AppPolicy.Normalize).Where(n => n.Length > 0).Distinct().ToList(),
        };
        if (normalized.Equivalent(_security)) return;
        _security = normalized;
        _pendingSecurity = normalized;
    }

    // ------------------------------------------------------------ Lokal amallar

    /// <summary>Mijoz "Tugatish"ni bosdi — serverga yuboriladigan sessionId (yo'q bo'lsa null).</summary>
    public string? SessionToEnd()
    {
        lock (_gate) return _view.Mode == ShellMode.InSession ? _view.SessionId : null;
    }

    public PinCheckResult EnterTechMode(string pin)
    {
        PinCheckResult result;
        lock (_gate) result = _pin.Check(_adminPin, pin);
        if (result == PinCheckResult.Ok)
        {
            Mutate(() =>
            {
                _techMode = true;
                Recompute();
            });
        }
        return result;
    }

    public void ExitTechMode() => Mutate(() =>
    {
        if (!_techMode) return;
        _techMode = false;
        Recompute();
        if (_view.IsLocked && !_paused) _pendingEffect = AgentEffect.SessionEnded;
    });

    /// <summary>Har soniyada: to'langan vaqt tugaganmi (offline holat ham).</summary>
    public void Tick() => Mutate(Recompute);

    /// <summary>Sessiya qayta ochilmagan bo'lsa, holatni o'zgartirishdan oldin tozalashni bajaradi.</summary>
    public void CleanupIfLocked(Action cleanup)
    {
        ArgumentNullException.ThrowIfNull(cleanup);
        lock (_gate)
        {
            if (_view.IsLocked && !_paused && _expired?.CleanupAfter is null) cleanup();
        }
    }

    // ------------------------------------------------------------ Ichki

    private bool Verify(string sessionId, DateTimeOffset paidUntil, string signature) =>
        _pc is not null && _signature.Verify(_pc.PcId, sessionId, paidUntil, signature);

    /// <summary>Kech kelgan tick: imzo to'g'ri va paidUntil hali oldinda bo'lsa — sessiya qayta ochiladi.</summary>
    private void RestoreExpired(SessionTickPayload p)
    {
        var exp = _expired!;
        if (!Verify(p.SessionId, p.PaidUntil, p.Signature)) return;
        if (_clock.Now is not { } now || p.PaidUntil <= now) return;
        _expired = null;
        _startedAt = exp.StartedAt;
        _adminUnlocked = false;
        _view = _view with
        {
            SessionId = exp.SessionId,
            PayMode = exp.PayMode,
            BalanceTiyin = exp.BalanceTiyin,
            PricePerMinuteTiyin = exp.PricePerMinuteTiyin,
            TotalChargedTiyin = exp.TotalChargedTiyin,
            PrepaidMinutes = exp.PrepaidMinutes,
            PrepaidAmountTiyin = exp.PrepaidAmountTiyin,
            LastEndReason = null,
            QrUrl = null,
        };
    }

    private void CloseSessionLocally(string? reason, bool cleanupImmediately = true)
    {
        var needsCleanup = _view.SessionId is not null || _adminUnlocked || _expired?.CleanupAfter is not null;
        if (_view.SessionId is not null) ResetChat();
        _paused = false;
        _paidUntil = null;
        _startedAt = null;
        _view = _view with
        {
            SessionId = null,
            PayMode = null,
            UsedSeconds = null,
            TotalChargedTiyin = null,
            PrepaidMinutes = null,
            PrepaidAmountTiyin = null,
            Orders = [],
            PaidSecondsLeft = null,
            MinutesLeft = null,
            SecondsLeft = null,
            WarningMinutesLeft = null,
            PricePerMinuteTiyin = null,
            LastEndReason = reason ?? _view.LastEndReason,
        };
        if (needsCleanup && cleanupImmediately && !_techMode) _pendingEffect = AgentEffect.SessionEnded;
    }

    private AgentEffect? _pendingEffect;

    private void Recompute()
    {
        var now = _clock.Now;
        // Glavniyda internet uzilsa yangi QR kelmaydi: eskirgani yashiriladi, ekran kod so'raydi
        if (_view.Offline && _view.QrUrl is not null && now >= _qrExpiresAt) _view = _view with { QrUrl = null };
        int? secondsLeft = null;
        if (!_paused && _view.SessionId is not null && _paidUntil is { } paid)
        {
            if (now is { } n && paid > n)
            {
                secondsLeft = (int)Math.Ceiling((paid - n).TotalSeconds);
            }
            else
            {
                // To'langan vaqt tugadi (server javob bermayapti yoki soat sinxronlanmagan) — qulf.
                // Server keyinroq shu sessiyani uzaytirsa (imzolangan tick) — tiklanadi.
                var cleanupAfter = _view.Connected ? now?.Add(LeaseRenewalGrace) : null;
                var expired = new ExpiredSession(
                    _view.SessionId!,
                    _startedAt,
                    _view.PayMode,
                    _view.BalanceTiyin,
                    _view.PricePerMinuteTiyin,
                    _view.TotalChargedTiyin,
                    _view.PrepaidMinutes,
                    _view.PrepaidAmountTiyin,
                    cleanupAfter);
                CloseSessionLocally(EndReason.PaidTimeOver, cleanupImmediately: cleanupAfter is null);
                _expired = expired;
            }
        }

        if (!_paused && !_techMode && _expired?.CleanupAfter is { } deadline && now >= deadline)
        {
            _expired = _expired with { CleanupAfter = null };
            _pendingEffect = AgentEffect.SessionEnded;
        }

        ShellMode mode;
        if (_techMode) mode = ShellMode.TechMode;
        else if (_paused) mode = ShellMode.Paused;
        else if (_view.SessionId is not null) mode = ShellMode.InSession;
        else if (_adminUnlocked) mode = ShellMode.AdminUnlocked;
        else if (_pc is null) mode = ShellMode.Connecting;
        else if (_maintenance) mode = ShellMode.Maintenance;
        else mode = ShellMode.Locked;

        int? usedSeconds = _paused ? _view.UsedSeconds : null;
        if (!_paused && _view.SessionId is not null && _startedAt is { } started && now is { } t)
        {
            usedSeconds = Math.Max(0, (int)(t - started).TotalSeconds);
        }

        int? leftSeconds = null;
        if (mode == ShellMode.InSession)
        {
            if (_view.PayMode == PayMode.Cash)
            {
                // Naqd: faqat oldindan kelishilgan vaqt bo'lsa qolgani bor; aks holda "Chiqish"gacha
                if (_view.PrepaidMinutes is { } prepaid && usedSeconds is { } used)
                    leftSeconds = Math.Max(0, prepaid * 60 - used);
            }
            else if (_view.PricePerMinuteTiyin is > 0 and { } price)
            {
                leftSeconds = (int)((_view.BalanceTiyin ?? 0) / price * 60 + (secondsLeft ?? 0));
            }
        }
        _view = _view with
        {
            Mode = mode,
            PaidSecondsLeft = secondsLeft,
            MinutesLeft = leftSeconds / 60,
            SecondsLeft = leftSeconds,
            UsedSeconds = usedSeconds,
        };
    }

    private void Mutate(Action change)
    {
        ShellView before, after;
        ChatView chatBefore, chatAfter;
        AgentEffect? effect;
        PcSecurityPolicy? security;
        lock (_gate)
        {
            before = _view;
            chatBefore = _chat;
            change();
            after = _view;
            chatAfter = _chat;
            effect = _pendingEffect;
            _pendingEffect = null;
            security = _pendingSecurity;
            _pendingSecurity = null;
        }
        if (!Equals(before, after)) ViewChanged?.Invoke(after);
        if (!ReferenceEquals(chatBefore, chatAfter) && !Equals(chatBefore, chatAfter)) ChatChanged?.Invoke(chatAfter);
        if (effect is { } e) Effect?.Invoke(e);
        if (security is not null) SecurityChanged?.Invoke(security);
    }
}
