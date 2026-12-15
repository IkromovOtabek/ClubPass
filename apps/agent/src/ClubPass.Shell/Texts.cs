using System.Globalization;

namespace ClubPass.Shell;

/// <summary>
/// UI matnlari (o'zbekcha va ruscha). Kod ichida faqat kalitlar ishlatiladi. Til qulf ekranidagi
/// UZ | RU tugmasi bilan almashadi; <see cref="Changed"/> — oynalar matnlarni qayta chizadi.
/// </summary>
internal static class Texts
{
    public const string Uz = "uz";
    public const string Ru = "ru";

    private static readonly Dictionary<string, string> UzDict = new()
    {
        ["lock.scan"] = "Telegram orqali QR kodni skanerlang",
        ["lock.scanHint"] = "Hisobingizdan to'lab, kompyuterni oching",
        ["lock.pc"] = "PC #{0}",
        ["lock.connecting"] = "Serverga ulanmoqda…",
        ["lock.offline"] = "Server bilan aloqa yo'q — ulanmoqda…",
        ["lock.noService"] = "ClubPass xizmati bilan aloqa yo'q",
        ["lock.noQr"] = "QR kod tayyorlanmoqda…",
        ["lock.online"] = "Onlayn",
        ["lock.download"] = "iOS va Android ilovasini yuklab olish",
        ["lock.downloadScan"] = "Ilovani yuklab olish uchun skanerlang",
        ["lock.downloadHint"] = "Telefon turi avtomatik aniqlanadi: App Store yoki Google Play",
        ["lock.backToQr"] = "Kompyuterni ochish QR kodi",
        ["lock.maintenance.title"] = "Texnik xizmat",
        ["lock.maintenance.text"] = "Kompyuter vaqtincha ishlamaydi. Administratorga murojaat qiling.",
        ["lock.paused.title"] = "Sessiya pauzada",
        ["lock.paused.text"] = "Vaqtingiz saqlanadi. Davom ettirish uchun administratorga murojaat qiling.",
        ["lock.ended.USER_REQUEST"] = "Sessiya tugatildi",
        ["lock.ended.AGENT_REQUEST"] = "Sessiya tugatildi",
        ["lock.ended.NO_BALANCE"] = "Balans tugadi — sessiya yopildi",
        ["lock.ended.AGENT_OFFLINE"] = "Aloqa uzilgani sababli sessiya yopildi",
        ["lock.ended.CLUB_BLOCKED"] = "Klub vaqtincha faol emas. Administratorga murojaat qiling.",
        ["lock.ended.ADMIN"] = "Administrator sessiyani yopdi",
        ["lock.ended.PAID_TIME_OVER"] = "To'langan vaqt tugadi",
        ["lock.ended.PREPAID_OVER"] = "To'langan vaqt tugadi",

        ["enroll.unclaimed.title"] = "Kompyuterni ulash",
        ["enroll.unclaimed.text"] = "Bu kompyuter hali klubga ulanmagan",
        ["enroll.waiting"] = "Server bilan bog'lanmoqda…",
        ["enroll.hint"] = "Admin panel → Kompyuter qo'shish → «Kod bilan ulash» ga shu kodni kiriting",
        ["enroll.expires"] = "Kod {0} gacha amal qiladi, keyin yangisi chiqadi",
        ["enroll.host"] = "Kompyuter nomi: {0}",
        ["enroll.pending.title"] = "So'rov yuborildi",
        ["enroll.pending.text"] = "Admin tasdiqlashini kuting",
        ["enroll.pending.club"] = "{0}: admin tasdiqlashini kuting",
        ["enroll.rejected.title"] = "Ulanish rad etildi",
        ["enroll.rejected.text"] = "Administratorga murojaat qiling",
        ["enroll.approved.title"] = "Tasdiqlandi",

        ["hud.mbps"] = "{0} Mbit/s",
        ["hud.ping"] = "ping {0} ms",
        ["hud.noInternet"] = "Internet yo'q",
        ["remote.view"] = "Administrator ekraningizni ko'ryapti",
        ["remote.control"] = "Administrator kompyuterni boshqaryapti",
        ["date.months"] = "yanvar,fevral,mart,aprel,may,iyun,iyul,avgust,sentabr,oktabr,noyabr,dekabr",
        ["date.weekdays"] = "yakshanba,dushanba,seshanba,chorshanba,payshanba,juma,shanba",
        ["date.long"] = "{0}-{1}, {2}",

        ["session.pc"] = "PC #{0}",
        ["session.seat"] = "JOY",
        ["session.offline"] = "Aloqa yo'q — {0} gacha ishlaydi",
        ["session.endConfirm"] = "Chiqasizmi? Sessiya yopiladi, hisob avtomatik yakunlanadi va kompyuter qulflanadi.",
        ["session.endFailed"] = "Sessiyani tugatib bo'lmadi. Telegram'dagi ClubPass ilovasidan tugating.",
        ["session.adminUnlocked"] = "Sessiyasiz",
        ["session.techMode"] = "Texnik rejim",
        ["session.techExit"] = "Chiqish",
        ["session.cash"] = "Naqd",
        ["session.wallet"] = "Hamyon",

        ["panel.used"] = "O'tgan vaqt",
        ["panel.left"] = "Qolgan vaqt",
        ["panel.balance"] = "Hisobingizda",
        ["panel.toPay"] = "To'lanadi (naqd)",
        ["panel.paid"] = "To'langan",
        ["panel.usedSum"] = "Ishlatildi",
        ["panel.order"] = "Buyurtma",
        ["panel.myOrders"] = "Buyurtmalarim",
        ["panel.exit"] = "Chiqish",
        ["panel.collapse"] = "Yig'ish",
        ["panel.expand"] = "Ochish",
        ["panel.hide"] = "Chetga yashirish",
        ["panel.close"] = "Yopish (pastdagi tugmadan qayta ochiladi)",
        ["panel.drag"] = "Sichqoncha bilan ushlab ko'chiring",
        ["panel.reopen"] = "Panelni ochish",
        ["set.gpu"] = "Videokarta sozlamalari",
        ["set.gpuMissing"] = "Videokarta sozlamalari dasturi topilmadi. Administratorni chaqiring.",
        ["panel.show"] = "Panelni ko'rsatish",
        ["panel.unlimited"] = "Chiqquncha",
        ["panel.settings"] = "Sozlamalar",

        ["warn.title"] = "Qolgan vaqt: {0} daqiqa",
        ["warn.wallet"] = "Hisobingizni to'ldiring",
        ["warn.cash"] = "Vaqtni uzaytirish uchun administratorga murojaat qiling",
        ["warn.voiceWallet"] = "Qolgan vaqt {0} daqiqa. Hisobingizni to'ldiring.",
        ["warn.voiceCash"] = "Qolgan vaqt {0} daqiqa. Vaqtni uzaytirish uchun administratorga murojaat qiling.",

        ["order.total"] = "Jami",
        ["order.payWallet"] = "Hisobdan",
        ["order.payCash"] = "Naqd",
        ["order.note"] = "Izoh (ixtiyoriy)",
        ["order.submit"] = "Buyurtma berish",
        ["order.sending"] = "Yuborilmoqda…",
        ["order.sent"] = "Buyurtma qabul qilindi — olib kelishadi",
        ["order.failed"] = "Buyurtma yuborilmadi",
        ["order.emptyMenu"] = "Menyu hali kiritilmagan",
        ["order.none"] = "Hali buyurtma yo'q",
        ["order.cashDue"] = "naqd to'lanadi",
        ["order.status.NEW"] = "Yuborildi",
        ["order.status.ACCEPTED"] = "Tayyorlanmoqda",
        ["order.status.DELIVERED"] = "Yetkazildi",
        ["order.status.CANCELLED"] = "Bekor qilindi",

        ["launcher.title"] = "O'yinlar",
        ["launcher.all"] = "Hammasi",
        ["launcher.other"] = "Boshqa",
        ["launcher.open"] = "Ochish",
        ["launcher.empty"] = "O'yinlar ro'yxati hali kiritilmagan",
        ["launcher.explorer"] = "Windows ish stoli (Explorer)",
        ["launcher.notInstalled"] = "{0} bu kompyuterda o'rnatilmagan. Administratorga murojaat qiling.",
        ["launcher.failed"] = "{0} ochilmadi.",

        ["set.sound"] = "Ovoz",
        ["set.soundOn"] = "Ovoz yoqilgan",
        ["set.volume"] = "Balandlik",
        ["set.mic"] = "Mikrofon",
        ["set.mouse"] = "Sichqoncha",
        ["set.mouseSpeed"] = "Sichqoncha tezligi",
        ["set.doubleClick"] = "Ikki marta bosish tezligi",
        ["set.mouseSwap"] = "Chap va o'ng tugmani almashtirish",
        ["set.brightness"] = "Ekran yorqinligi",
        ["set.layout"] = "Klaviatura tili",
        ["set.mute"] = "Ovozsiz",
        ["set.output"] = "Ovoz chiqishi",
        ["set.headphones"] = "Naushnik",
        ["set.speakers"] = "Kolonka",
        ["set.micMute"] = "Mikrofonni o'chirish",

        ["pin.title"] = "Texnik rejim",
        ["pin.prompt"] = "Administrator PIN kodi:",
        ["pin.ok"] = "Kirish",
        ["pin.cancel"] = "Bekor qilish",
        ["pin.Wrong"] = "PIN noto'g'ri",
        ["pin.NotConfigured"] = "PIN o'rnatilmagan (admin panel → klub sozlamalari)",
        ["pin.TooManyAttempts"] = "Juda ko'p urinish — 5 daqiqadan keyin qayta urining",

        ["lock.codeLogin"] = "Kod bilan kirish",
        ["lock.codeTitle"] = "Kassir bergan 6 xonali kod",
        ["lock.codeHint"] = "Kodni kassada oling — naqd yoki hisobingizdan to'lab",
        ["lock.codeSubmit"] = "Kirish",
        ["lock.codeChecking"] = "Tekshirilmoqda…",
        ["lock.codeBack"] = "QR kodga qaytish",
        ["lock.news"] = "KLUB YANGILIKLARI",
        ["code.InvalidFormat"] = "Kod 6 ta raqamdan iborat",
        ["code.WrongCode"] = "Kod noto'g'ri yoki muddati o'tgan",
        ["code.TooManyAttempts"] = "Juda ko'p noto'g'ri urinish — 10 daqiqadan keyin qayta urining",
        ["code.Offline"] = "Server bilan aloqa yo'q — birozdan keyin urinib ko'ring",
        ["code.Rejected"] = "Kod bilan kirib bo'lmadi",

        ["panel.chat"] = "Administrator",
        ["chat.call"] = "Administratorni chaqirish",
        ["chat.callSent"] = "Chaqiruv yuborildi",
        ["chat.placeholder"] = "Xabar yozing…",
        ["chat.empty"] = "Savol bo'lsa yozing yoki administratorni chaqiring",
        ["chat.send"] = "Yuborish",
        ["chat.sending"] = "Yuborilmoqda…",
        ["chat.failed"] = "Xabar yuborilmadi",
        ["chat.offline"] = "Server bilan aloqa yo'q",
        ["chat.tooMany"] = "Juda ko'p xabar — biroz kuting",

        ["confirm.title"] = "ClubPass",
    };

    private static readonly Dictionary<string, string> RuDict = new()
    {
        ["lock.scan"] = "Отсканируйте QR-код через Telegram",
        ["lock.scanHint"] = "Оплатите со счёта и откройте компьютер",
        ["lock.pc"] = "ПК #{0}",
        ["lock.connecting"] = "Подключение к серверу…",
        ["lock.offline"] = "Нет связи с сервером — подключаемся…",
        ["lock.noService"] = "Нет связи со службой ClubPass",
        ["lock.noQr"] = "Готовим QR-код…",
        ["lock.online"] = "Онлайн",
        ["lock.download"] = "Скачать приложение для iOS и Android",
        ["lock.downloadScan"] = "Отсканируйте, чтобы скачать приложение",
        ["lock.downloadHint"] = "Тип телефона определится автоматически: App Store или Google Play",
        ["lock.backToQr"] = "QR-код для открытия компьютера",
        ["lock.maintenance.title"] = "Техническое обслуживание",
        ["lock.maintenance.text"] = "Компьютер временно не работает. Обратитесь к администратору.",
        ["lock.paused.title"] = "Сеанс на паузе",
        ["lock.paused.text"] = "Ваше время сохранено. Чтобы продолжить, обратитесь к администратору.",
        ["lock.ended.USER_REQUEST"] = "Сеанс завершён",
        ["lock.ended.AGENT_REQUEST"] = "Сеанс завершён",
        ["lock.ended.NO_BALANCE"] = "Закончился баланс — сеанс закрыт",
        ["lock.ended.AGENT_OFFLINE"] = "Сеанс закрыт из-за потери связи",
        ["lock.ended.CLUB_BLOCKED"] = "Клуб временно недоступен. Обратитесь к администратору.",
        ["lock.ended.ADMIN"] = "Администратор закрыл сеанс",
        ["lock.ended.PAID_TIME_OVER"] = "Оплаченное время истекло",
        ["lock.ended.PREPAID_OVER"] = "Оплаченное время истекло",

        ["enroll.unclaimed.title"] = "Подключение компьютера",
        ["enroll.unclaimed.text"] = "Этот компьютер ещё не подключён к клубу",
        ["enroll.waiting"] = "Связываемся с сервером…",
        ["enroll.hint"] = "Админ-панель → Добавить ПК → «Подключение по коду» — введите этот код",
        ["enroll.expires"] = "Код действует до {0}, затем появится новый",
        ["enroll.host"] = "Имя компьютера: {0}",
        ["enroll.pending.title"] = "Запрос отправлен",
        ["enroll.pending.text"] = "Дождитесь подтверждения администратора",
        ["enroll.pending.club"] = "{0}: дождитесь подтверждения администратора",
        ["enroll.rejected.title"] = "В подключении отказано",
        ["enroll.rejected.text"] = "Обратитесь к администратору",
        ["enroll.approved.title"] = "Подтверждено",

        ["hud.mbps"] = "{0} Мбит/с",
        ["hud.ping"] = "пинг {0} мс",
        ["hud.noInternet"] = "Нет интернета",
        ["remote.view"] = "Администратор смотрит ваш экран",
        ["remote.control"] = "Администратор управляет компьютером",
        ["date.months"] = "января,февраля,марта,апреля,мая,июня,июля,августа,сентября,октября,ноября,декабря",
        ["date.weekdays"] = "воскресенье,понедельник,вторник,среда,четверг,пятница,суббота",
        ["date.long"] = "{0} {1}, {2}",

        ["session.pc"] = "ПК #{0}",
        ["session.seat"] = "МЕСТО",
        ["session.offline"] = "Нет связи — работает до {0}",
        ["session.endConfirm"] = "Выйти? Сеанс закроется, расчёт завершится автоматически, компьютер заблокируется.",
        ["session.endFailed"] = "Не удалось завершить сеанс. Завершите его в приложении ClubPass в Telegram.",
        ["session.adminUnlocked"] = "Без сеанса",
        ["session.techMode"] = "Тех. режим",
        ["session.techExit"] = "Выход",
        ["session.cash"] = "Наличные",
        ["session.wallet"] = "Кошелёк",

        ["panel.used"] = "Прошло времени",
        ["panel.left"] = "Осталось",
        ["panel.balance"] = "На вашем счёте",
        ["panel.toPay"] = "К оплате (наличные)",
        ["panel.paid"] = "Оплачено",
        ["panel.usedSum"] = "Использовано",
        ["panel.order"] = "Заказ",
        ["panel.myOrders"] = "Мои заказы",
        ["panel.exit"] = "Выход",
        ["panel.collapse"] = "Свернуть",
        ["panel.expand"] = "Развернуть",
        ["panel.hide"] = "Скрыть к краю",
        ["panel.close"] = "Закрыть (откроется кнопкой внизу)",
        ["panel.drag"] = "Перетащите мышью",
        ["panel.reopen"] = "Открыть панель",
        ["set.gpu"] = "Настройки видеокарты",
        ["set.gpuMissing"] = "Программа настроек видеокарты не найдена. Позовите администратора.",
        ["panel.show"] = "Показать панель",
        ["panel.unlimited"] = "До выхода",
        ["panel.settings"] = "Настройки",

        ["warn.title"] = "Осталось: {0} мин",
        ["warn.wallet"] = "Пополните счёт",
        ["warn.cash"] = "Чтобы продлить время, обратитесь к администратору",
        ["warn.voiceWallet"] = "Осталось {0} минут. Пополните счёт.",
        ["warn.voiceCash"] = "Осталось {0} минут. Чтобы продлить время, обратитесь к администратору.",

        ["order.total"] = "Итого",
        ["order.payWallet"] = "Со счёта",
        ["order.payCash"] = "Наличные",
        ["order.note"] = "Комментарий (необязательно)",
        ["order.submit"] = "Оформить заказ",
        ["order.sending"] = "Отправка…",
        ["order.sent"] = "Заказ принят — скоро принесут",
        ["order.failed"] = "Заказ не отправлен",
        ["order.emptyMenu"] = "Меню ещё не заполнено",
        ["order.none"] = "Заказов пока нет",
        ["order.cashDue"] = "оплата наличными",
        ["order.status.NEW"] = "Отправлен",
        ["order.status.ACCEPTED"] = "Готовится",
        ["order.status.DELIVERED"] = "Доставлен",
        ["order.status.CANCELLED"] = "Отменён",

        ["launcher.title"] = "Игры",
        ["launcher.all"] = "Все",
        ["launcher.other"] = "Другое",
        ["launcher.open"] = "Открыть",
        ["launcher.empty"] = "Список игр ещё не заполнен",
        ["launcher.explorer"] = "Рабочий стол Windows (Explorer)",
        ["launcher.notInstalled"] = "{0} не установлена на этом компьютере. Обратитесь к администратору.",
        ["launcher.failed"] = "Не удалось открыть {0}.",

        ["set.sound"] = "Звук",
        ["set.soundOn"] = "Звук включён",
        ["set.volume"] = "Громкость",
        ["set.mic"] = "Микрофон",
        ["set.mouse"] = "Мышь",
        ["set.mouseSpeed"] = "Скорость мыши",
        ["set.doubleClick"] = "Скорость двойного щелчка",
        ["set.mouseSwap"] = "Поменять левую и правую кнопки",
        ["set.brightness"] = "Яркость экрана",
        ["set.layout"] = "Язык клавиатуры",
        ["set.mute"] = "Без звука",
        ["set.output"] = "Вывод звука",
        ["set.headphones"] = "Наушники",
        ["set.speakers"] = "Колонки",
        ["set.micMute"] = "Выключить микрофон",

        ["pin.title"] = "Тех. режим",
        ["pin.prompt"] = "PIN администратора:",
        ["pin.ok"] = "Войти",
        ["pin.cancel"] = "Отмена",
        ["pin.Wrong"] = "Неверный PIN",
        ["pin.NotConfigured"] = "PIN не задан (админ-панель → настройки клуба)",
        ["pin.TooManyAttempts"] = "Слишком много попыток — повторите через 5 минут",

        ["lock.codeLogin"] = "Вход по коду",
        ["lock.codeTitle"] = "6-значный код от кассира",
        ["lock.codeHint"] = "Код выдаёт кассир — оплата наличными или со счёта",
        ["lock.codeSubmit"] = "Войти",
        ["lock.codeChecking"] = "Проверяем…",
        ["lock.codeBack"] = "Назад к QR-коду",
        ["lock.news"] = "НОВОСТИ КЛУБА",
        ["code.InvalidFormat"] = "Код состоит из 6 цифр",
        ["code.WrongCode"] = "Неверный или просроченный код",
        ["code.TooManyAttempts"] = "Слишком много неверных попыток — попробуйте через 10 минут",
        ["code.Offline"] = "Нет связи с сервером — попробуйте чуть позже",
        ["code.Rejected"] = "Не удалось войти по коду",

        ["panel.chat"] = "Администратор",
        ["chat.call"] = "Вызвать администратора",
        ["chat.callSent"] = "Вызов отправлен",
        ["chat.placeholder"] = "Напишите сообщение…",
        ["chat.empty"] = "Если есть вопрос — напишите или вызовите администратора",
        ["chat.send"] = "Отправить",
        ["chat.sending"] = "Отправляем…",
        ["chat.failed"] = "Сообщение не отправлено",
        ["chat.offline"] = "Нет связи с сервером",
        ["chat.tooMany"] = "Слишком много сообщений — подождите немного",

        ["confirm.title"] = "ClubPass",
    };

    /// <summary>Joriy til (uz yoki ru)</summary>
    public static string Language { get; private set; } = Uz;

    public static event Action? Changed;

    public static void SetLanguage(string language)
    {
        var next = language == Ru ? Ru : Uz;
        if (next == Language) return;
        Language = next;
        Changed?.Invoke();
    }

    private static Dictionary<string, string> Current => Language == Ru ? RuDict : UzDict;

    public static string Get(string key) =>
        Current.TryGetValue(key, out var v) ? v : UzDict.TryGetValue(key, out var uz) ? uz : key;

    public static string Get(string key, params object[] args) =>
        string.Format(CultureInfo.InvariantCulture, Get(key), args);

    public static string? Maybe(string key) =>
        Current.TryGetValue(key, out var v) ? v : UzDict.TryGetValue(key, out var uz) ? uz : null;

    /// <summary>"2-dekabr, chorshanba" / "2 декабря, среда"</summary>
    public static string LongDate(DateTime d) =>
        Get("date.long", d.Day, Get("date.months").Split(',')[d.Month - 1], Get("date.weekdays").Split(',')[(int)d.DayOfWeek]);
}
