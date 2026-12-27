namespace ClubPass.Core.State;

/// <summary>Shell ekranining rejimi.</summary>
public enum ShellMode
{
    /// <summary>Server bilan hali birinchi aloqa yo'q — qulf, QR'siz</summary>
    Connecting,

    /// <summary>Qulf, QR ko'rsatiladi</summary>
    Locked,

    /// <summary>Qulf, "texnik xizmat" (admin texnik rejimga o'tkazgan)</summary>
    Maintenance,

    /// <summary>Ochiq: mijoz sessiyasi (burchakda kichik oyna)</summary>
    InSession,

    /// <summary>Ochiq: admin paneldan sessiyasiz ochilgan</summary>
    AdminUnlocked,

    /// <summary>Ochiq: PIN bilan lokal texnik rejim</summary>
    TechMode,

    /// <summary>Qulf: kompyuter hali klubga ulanmagan — ulanish kodi yoki admin tasdig'ini kutish</summary>
    Enrolling,

    /// <summary>Qulf: admin sessiyani pauzaga qo'ydi — PC band, QR/kod yo'q</summary>
    Paused,
}

/// <summary>Ulanish kutilayotgan ekran ma'lumoti (<see cref="ShellMode.Enrolling"/>)</summary>
public sealed record EnrollView
{
    /// <summary><see cref="Protocol.EnrollmentStatus"/>; server hali javob bermagan bo'lsa null</summary>
    public string? Status { get; init; }

    /// <summary>UNCLAIMED: ekrandagi 8 belgili kod</summary>
    public string? ClaimCode { get; init; }

    public DateTimeOffset? ClaimExpiresAt { get; init; }
    public string? ClubName { get; init; }
    public string? Hostname { get; init; }
    public string? MacAddress { get; init; }
    public string? LocalIp { get; init; }
}

/// <summary>Service → Shell: ekranda nima ko'rsatilishi kerak (IPC orqali yuboriladi).</summary>
public sealed record ShellView
{
    public ShellMode Mode { get; init; } = ShellMode.Connecting;
    public bool Connected { get; init; }
    public int? PcNumber { get; init; }
    public string? ClubName { get; init; }
    public string? ZoneName { get; init; }
    public string? QrUrl { get; init; }
    public string? SessionId { get; init; }
    /// <summary>WALLET — hamyon balansi; CASH sessiyada null</summary>
    public long? BalanceTiyin { get; init; }
    public long? PricePerMinuteTiyin { get; init; }

    /// <summary><see cref="Protocol.PayMode"/> (faqat sessiyada)</summary>
    public string? PayMode { get; init; }

    /// <summary>Sessiya boshidan o'tgan vaqt (soniya)</summary>
    public int? UsedSeconds { get; init; }

    /// <summary>Hisoblangan summa: hamyondan yechilgan yoki naqd to'lanadigan</summary>
    public long? TotalChargedTiyin { get; init; }

    /// <summary>Naqd sessiya: oldindan kelishilgan daqiqalar</summary>
    public int? PrepaidMinutes { get; init; }

    /// <summary>Joriy sessiyadagi buyurtmalar (yangisi birinchi)</summary>
    public IReadOnlyList<Protocol.OrderView> Orders { get; init; } = [];

    /// <summary>To'langan vaqtdan qolgani (soniya, butun) — faqat InSession</summary>
    public int? PaidSecondsLeft { get; init; }

    /// <summary>Balans taxminan necha daqiqaga yetadi (to'langan qoldiq + balans / narx)</summary>
    public int? MinutesLeft { get; init; }

    /// <summary>Qolgan vaqt soniyada (panel taymeri uchun; <see cref="MinutesLeft"/> — shuning butun daqiqasi)</summary>
    public int? SecondsLeft { get; init; }

    /// <summary>Server ogohlantirishi (balans kam)</summary>
    public int? WarningMinutesLeft { get; init; }

    /// <summary>Oxirgi tugagan sessiya sababi (qulf ekranida qisqa xabar uchun)</summary>
    public string? LastEndReason { get; init; }

    public bool PinConfigured { get; init; }

    /// <summary>Server manzili (fon rasmi, ilovani yuklab olish QR'i, tezlik o'lchovi uchun)</summary>
    public string? ServerUrl { get; init; }

    /// <summary>Internetsiz klub: qulf ekranida QR va ilova o'rniga darhol kod kiritish</summary>
    public bool Offline { get; init; }

    /// <summary>Ekran foni: tayyor fon kaliti, `asset:&lt;uuid&gt;` yoki https havola; null — neon</summary>
    public string? Background { get; init; }

    /// <summary>Ekran shabloni (`PC_THEMES`); null — neon</summary>
    public string? Theme { get; init; }

    /// <summary>Klub egasining tema moslamalari; null — tema o'z holicha</summary>
    public Protocol.PcThemeOptions? ThemeOptions { get; init; }

    /// <summary>Naqd, summa bilan ochilgan sessiya: mijoz bergan summa</summary>
    public long? PrepaidAmountTiyin { get; init; }

    /// <summary>Faqat <see cref="ShellMode.Enrolling"/> rejimida</summary>
    public EnrollView? Enrollment { get; init; }

    /// <summary>Ulanishni kutish ekrani (xizmat ulanish siklidan har javobda yuboradi)</summary>
    public static ShellView ForEnrollment(Net.EnrollProgress progress, Protocol.DeviceInfo info, string serverUrl)
    {
        ArgumentNullException.ThrowIfNull(progress);
        ArgumentNullException.ThrowIfNull(info);
        var state = progress.State;
        return new ShellView
        {
            Mode = ShellMode.Enrolling,
            Connected = progress.Online,
            ClubName = state?.ClubName,
            ServerUrl = serverUrl.TrimEnd('/'),
            Enrollment = new EnrollView
            {
                Status = state?.Status,
                ClaimCode = state?.Status == Protocol.EnrollmentStatus.Unclaimed ? state.ClaimCode : null,
                ClaimExpiresAt = state?.Status == Protocol.EnrollmentStatus.Unclaimed ? state.ClaimExpiresAt : null,
                ClubName = state?.ClubName,
                Hostname = info.Hostname,
                MacAddress = info.MacAddress,
                LocalIp = info.LocalIp,
            },
        };
    }

    public bool IsLocked => Mode is ShellMode.Connecting or ShellMode.Locked or ShellMode.Maintenance or ShellMode.Enrolling or ShellMode.Paused;
}
