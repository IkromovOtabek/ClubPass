using System.Globalization;

namespace ClubPass.Shell;

/// <summary>UI matnlari (o'zbekcha). Kod ichida faqat kalitlar ishlatiladi.</summary>
internal static class Texts
{
    private static readonly Dictionary<string, string> Uz = new()
    {
        ["lock.scan"] = "Telegram orqali QR kodni skanerlang",
        ["lock.scanHint"] = "Telefon kamerasi yoki ClubPass ilovasidagi \"QR kodni skanerlash\" tugmasi",
        ["lock.pc"] = "Kompyuter #{0}",
        ["lock.connecting"] = "Serverga ulanmoqda…",
        ["lock.offline"] = "Server bilan aloqa yo'q — ulanmoqda…",
        ["lock.noService"] = "ClubPass xizmati bilan aloqa yo'q",
        ["lock.noQr"] = "QR kod tayyorlanmoqda…",
        ["lock.maintenance.title"] = "Texnik xizmat",
        ["lock.maintenance.text"] = "Kompyuter vaqtincha ishlamaydi. Administratorga murojaat qiling.",
        ["lock.ended.USER_REQUEST"] = "Sessiya tugatildi",
        ["lock.ended.AGENT_REQUEST"] = "Sessiya tugatildi",
        ["lock.ended.NO_BALANCE"] = "Balans tugadi — sessiya yopildi",
        ["lock.ended.AGENT_OFFLINE"] = "Aloqa uzilgani sababli sessiya yopildi",
        ["lock.ended.ADMIN"] = "Administrator sessiyani yopdi",
        ["lock.ended.PAID_TIME_OVER"] = "To'langan vaqt tugadi",

        ["session.pc"] = "PC #{0}",
        ["session.left"] = "Taxminan {0} daqiqa",
        ["session.balance"] = "Balans: {0}",
        ["session.offline"] = "Aloqa yo'q — {0} gacha ishlaydi",
        ["session.warning"] = "Balans {0} daqiqaga yetadi. Telegram'da to'ldiring.",
        ["session.end"] = "Tugatish",
        ["session.endConfirm"] = "Sessiyani tugatasizmi? Kompyuter qulflanadi.",
        ["session.endFailed"] = "Sessiyani tugatib bo'lmadi. Telegram'dagi ClubPass ilovasidan tugating.",
        ["session.adminUnlocked"] = "Administrator ochgan",
        ["session.techMode"] = "Texnik rejim",
        ["session.techExit"] = "Chiqish",

        ["pin.title"] = "Texnik rejim",
        ["pin.prompt"] = "Administrator PIN kodi:",
        ["pin.ok"] = "Kirish",
        ["pin.cancel"] = "Bekor qilish",
        ["pin.Wrong"] = "PIN noto'g'ri",
        ["pin.NotConfigured"] = "PIN o'rnatilmagan (admin panel → klub sozlamalari)",
        ["pin.TooManyAttempts"] = "Juda ko'p urinish — 5 daqiqadan keyin qayta urining",

        ["confirm.title"] = "ClubPass",
    };

    public static string Get(string key) => Uz.TryGetValue(key, out var v) ? v : key;

    public static string Get(string key, params object[] args) =>
        string.Format(CultureInfo.InvariantCulture, Get(key), args);

    public static string? Maybe(string key) => Uz.TryGetValue(key, out var v) ? v : null;
}
