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
    public long? BalanceTiyin { get; init; }
    public long? PricePerMinuteTiyin { get; init; }

    /// <summary>To'langan vaqtdan qolgani (soniya, butun) — faqat InSession</summary>
    public int? PaidSecondsLeft { get; init; }

    /// <summary>Balans taxminan necha daqiqaga yetadi (to'langan qoldiq + balans / narx)</summary>
    public int? MinutesLeft { get; init; }

    /// <summary>Server ogohlantirishi (balans kam)</summary>
    public int? WarningMinutesLeft { get; init; }

    /// <summary>Oxirgi tugagan sessiya sababi (qulf ekranida qisqa xabar uchun)</summary>
    public string? LastEndReason { get; init; }

    public bool PinConfigured { get; init; }

    public bool IsLocked => Mode is ShellMode.Connecting or ShellMode.Locked or ShellMode.Maintenance;
}
