using ClubPass.Core.Protocol;

namespace ClubPass.Core.State;

/// <summary>
/// Administrator bilan suhbat (sessiya panelidagi tab). <see cref="ShellView"/>dan alohida yuboriladi —
/// u har soniyada o'zgaradi, suhbat esa faqat xabar kelganda.
/// </summary>
public sealed record ChatView
{
    /// <summary>Ekranda saqlanadigan oxirgi xabarlar soni</summary>
    public const int MaxMessages = 50;

    public static readonly ChatView Empty = new();

    /// <summary>Eskisi birinchi</summary>
    public IReadOnlyList<ChatMessageView> Messages { get; init; } = [];

    /// <summary>Tab yopiq paytda kelgan xodim javoblari</summary>
    public int Unread { get; init; }
}
