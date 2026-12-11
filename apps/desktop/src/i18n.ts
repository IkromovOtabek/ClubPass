// Desktop qobig'ining o'z matnlari (panel matnlari admin ilovasida). Til — config.locale, standart uz.

const uz = {
  appName: 'ClubPass Admin',
  trayOpen: 'Panelni ochish',
  trayServer: 'Server manzili…',
  trayAutoStart: 'Kompyuter yoqilganda ishga tushsin',
  trayCheckUpdate: 'Yangilanishni tekshirish',
  trayInstallUpdate: 'Yangilash va qayta ishga tushirish',
  trayReload: 'Sahifani yangilash',
  trayQuit: 'Chiqish',
  hiddenTitle: 'ClubPass ishlashda davom etmoqda',
  hiddenBody: 'Bildirishnomalar keladi. Ochish uchun tray belgisini bosing.',
  updateReadyTitle: 'Yangi versiya yuklandi',
  updateReadyBody: 'Ilova qayta ishga tushganda o‘rnatiladi.',
  updateNone: 'Siz eng so‘nggi versiyadan foydalanyapsiz.',
  updateDisabled: 'Avtomatik yangilanish sozlanmagan.',
  updateError: 'Yangilanishni tekshirib bo‘lmadi.',
  setupTitle: 'Server manzili',
  setupIntro: 'Klub admin panelining manzilini kiriting (masalan, https://admin.clubpass.uz).',
  setupLabel: 'Panel manzili',
  setupSave: 'Saqlash va ochish',
  setupTest: 'Ulanishni tekshirish',
  setupRetry: 'Qayta urinish',
  setupTesting: 'Tekshirilmoqda…',
  setupOk: 'Server javob berdi.',
  setupFail: 'Serverga ulanib bo‘lmadi. Manzil va internetni tekshiring.',
  setupInvalid: 'Manzil http:// yoki https:// bilan boshlanishi kerak.',
  setupOffline: 'Panel ochilmadi — server javob bermayapti. Avtomatik qayta urinilmoqda…',
  setupInsecure: 'Diqqat: http:// orqali ulanish shifrlanmagan. Prod serverda https ishlating.',
} as const;

export type DesktopTexts = { [K in keyof typeof uz]: string };

const ru: DesktopTexts = {
  appName: 'ClubPass Admin',
  trayOpen: 'Открыть панель',
  trayServer: 'Адрес сервера…',
  trayAutoStart: 'Запускать при включении компьютера',
  trayCheckUpdate: 'Проверить обновления',
  trayInstallUpdate: 'Обновить и перезапустить',
  trayReload: 'Обновить страницу',
  trayQuit: 'Выход',
  hiddenTitle: 'ClubPass продолжает работать',
  hiddenBody: 'Уведомления будут приходить. Нажмите на значок в трее, чтобы открыть.',
  updateReadyTitle: 'Новая версия загружена',
  updateReadyBody: 'Она установится при следующем запуске.',
  updateNone: 'У вас последняя версия.',
  updateDisabled: 'Автообновление не настроено.',
  updateError: 'Не удалось проверить обновления.',
  setupTitle: 'Адрес сервера',
  setupIntro: 'Введите адрес админ-панели клуба (например, https://admin.clubpass.uz).',
  setupLabel: 'Адрес панели',
  setupSave: 'Сохранить и открыть',
  setupTest: 'Проверить подключение',
  setupRetry: 'Повторить',
  setupTesting: 'Проверка…',
  setupOk: 'Сервер отвечает.',
  setupFail: 'Не удалось подключиться. Проверьте адрес и интернет.',
  setupInvalid: 'Адрес должен начинаться с http:// или https://.',
  setupOffline: 'Панель не открылась — сервер не отвечает. Повторяем автоматически…',
  setupInsecure: 'Внимание: соединение по http:// не шифруется. На проде используйте https.',
};

export function texts(locale: string): DesktopTexts {
  return locale.toLowerCase().startsWith('ru') ? ru : uz;
}
