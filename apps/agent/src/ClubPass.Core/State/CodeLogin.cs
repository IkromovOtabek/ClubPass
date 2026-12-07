using ClubPass.Core.Protocol;

namespace ClubPass.Core.State;

/// <summary>Kod bilan kirish natijasi (qulf ekranidagi xabar uchun)</summary>
public enum CodeLoginOutcome
{
    /// <summary>Qabul qilindi — server odatdagi `session.start` yuboradi</summary>
    Ok,

    /// <summary>6 ta raqam emas (serverga yuborilmaydi)</summary>
    InvalidFormat,

    /// <summary>Kod noto'g'ri yoki muddati o'tgan (404)</summary>
    WrongCode,

    /// <summary>Bir kompyuterdan ko'p noto'g'ri urinish — vaqtincha blok (429)</summary>
    TooManyAttempts,

    /// <summary>Server bilan aloqa yo'q yoki javob kelmadi</summary>
    Offline,

    /// <summary>Boshqa rad javobi — server matni ko'rsatiladi</summary>
    Rejected,
}

/// <summary>Kassir bergan bir martalik 6 xonali kod (agentCodeLoginSchema: <c>^\d{6}$</c>).</summary>
public static class CodeLogin
{
    public const int Length = 6;

    /// <summary>Kiritilgan matndan faqat ASCII raqamlar, ko'pi bilan 6 ta</summary>
    public static string Normalize(string? input)
    {
        if (string.IsNullOrEmpty(input)) return "";
        var digits = input.Where(char.IsAsciiDigit).Take(Length).ToArray();
        return new string(digits);
    }

    public static bool IsValid(string? code) => code is { Length: Length } && code.All(char.IsAsciiDigit);

    public static CodeLoginOutcome Classify(CodeLoginAck? ack) => ack switch
    {
        null => CodeLoginOutcome.Offline,
        { Ok: true } => CodeLoginOutcome.Ok,
        { Status: 429 } => CodeLoginOutcome.TooManyAttempts,
        { Status: 404 } => CodeLoginOutcome.WrongCode,
        { Status: null, Error: null } => CodeLoginOutcome.Offline,
        _ => CodeLoginOutcome.Rejected,
    };
}
