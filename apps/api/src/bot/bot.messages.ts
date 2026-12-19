import { formatSum, SessionEndReason, type SessionEndReasonValue } from '@clubpass/shared';

/** Bot matnlari (o'zbekcha). Ko'p tillilik qo'shilganda shu lug'at kengaytiriladi. */
const topupSource = { CASH: 'naqd, klub kassasi', CLICK: 'Click', PAYME: 'Payme' } as const;

export const botText = {
  start: (name: string | undefined) =>
    'Assalomu alaykum' +
    (name ? ', ' + name : '') +
    '!\n\nClubPass — kompyuter klublarida navbatsiz va kassirsiz o‘ynash.\n' +
    '1. Kompyuter ekranidagi QR kodni telefon kamerasi bilan skanerlang.\n' +
    '2. Mini App‘da «Boshlash» tugmasini bosing — kompyuter ochiladi.\n' +
    'Vaqt daqiqa bo‘yicha hamyoningizdan yechiladi.',
  openApp: 'ClubPass‘ni ochish',
  menuButton: 'ClubPass',
  help:
    'Buyruqlar:\n/start — Mini App‘ni ochish\n/help — yordam\n\n' +
    'Savol bo‘lsa, klub administratoriga murojaat qiling.',
  phoneSaved: 'Rahmat! Telefon raqamingiz saqlandi ✅',
  phoneNotOwn: 'Iltimos, faqat o‘zingizning raqamingizni ulashing.',
  phoneTaken: 'Bu raqam boshqa akkauntga bog‘langan. Klub administratoriga murojaat qiling.',
  phoneInvalid: 'Telefon raqami noto‘g‘ri.',
  loginRequest: (r: { code: string; device: string | null; intent: 'login' | 'link' }) =>
    (r.intent === 'login'
      ? '🔐 ClubPass ilovasiga kirish so‘rovi'
      : '🔗 Telegram‘ni ClubPass hisobingizga ulash so‘rovi') +
    (r.device ? '\nQurilma: ' + r.device : '') +
    '\n\nKod: ' +
    r.code +
    '\n\nIlovadagi kod shu bilan bir xil bo‘lsa — «Tasdiqlash»ni bosing.\n' +
    'Agar bu so‘rovni siz yubormagan bo‘lsangiz, «Rad etish»ni bosing va hech kimga havolani bermang.',
  loginApprove: '✅ Tasdiqlash',
  loginReject: '❌ Rad etish',
  loginApproved: '✅ Tasdiqlandi. Ilovaga qayting — kirish avtomatik bajariladi.',
  loginLinked: '✅ Telegram hisobingizga ulandi. Ilovaga qayting.',
  loginConflict:
    'Bu Telegram akkaunti boshqa ClubPass hisobiga ulangan. Ilovadan chiqib, Telegram bilan kiring.',
  loginRejected: 'So‘rov rad etildi.',
  loginExpired: 'So‘rov eskirgan yoki allaqachon ishlatilgan. Ilovada qaytadan urinib ko‘ring.',
  lowBalance: (minutesLeft: number, balance: string) =>
    '⚠️ Balansingiz ' +
    minutesLeft +
    ' daqiqaga yetadi (' +
    formatSum(balance) +
    ').\nSessiya to‘xtab qolmasligi uchun hamyonni to‘ldiring.',
  topup: (amount: string, balance: string, source: 'CASH' | 'CLICK' | 'PAYME') =>
    '✅ Hisobingiz ' +
    formatSum(amount) +
    ' ga to‘ldirildi (' +
    topupSource[source] +
    ').\nBalans: ' +
    formatSum(balance),
  sessionEnded: (p: {
    reason: SessionEndReasonValue;
    pcNumber: number;
    clubName: string;
    minutes: number;
    total: string;
    balance: string;
  }) =>
    endTitle[p.reason] +
    '\n\n' +
    p.clubName +
    ', PC #' +
    p.pcNumber +
    '\nDavomiyligi: ' +
    p.minutes +
    ' daqiqa\nJami: ' +
    formatSum(p.total) +
    '\nBalans: ' +
    formatSum(p.balance),
  chatReply: (clubName: string, body: string) =>
    '💬 ' + clubName + ':\n\n' + body + '\n\nJavob berish uchun ClubPass → Chat bo‘limini oching.',
  birthday: (clubName: string, amount: string) =>
    '🎂 Tug‘ilgan kuningiz bilan!\n\n' +
    clubName +
    ' sizga ' +
    formatSum(amount) +
    ' bonus sovg‘a qildi. Bonus barcha hamkor klublarda o‘yin va bar uchun ishlaydi.',
  booking: (p: {
    kind: 'created' | 'cancelled' | 'noShow';
    clubName: string;
    pcNumber: number;
    /** Klub vaqtida "02.12 19:00–21:00" */
    when: string;
    deposit: string;
    refunded: boolean;
  }) => {
    const place = p.clubName + ', PC #' + p.pcNumber + '\n' + p.when;
    if (p.kind === 'created') {
      return (
        '📅 Bron qabul qilindi\n\n' +
        place +
        (p.deposit !== '0'
          ? '\nDepozit: ' + formatSum(p.deposit) + ' (kelganingizda qaytadi)'
          : '') +
        '\n\nKompyuter boshlanishdan 15 daqiqa oldin faqat siz uchun ochiladi — QR kodni skanerlang.'
      );
    }
    if (p.kind === 'cancelled') {
      return (
        '❌ Bron bekor qilindi\n\n' +
        place +
        (p.deposit !== '0'
          ? p.refunded
            ? '\nDepozit qaytarildi: ' + formatSum(p.deposit)
            : '\nDepozit qaytarilmadi (kech bekor qilindi)'
          : '')
      );
    }
    return (
      '⌛ Bron muddati o‘tdi — kelmadingiz\n\n' +
      place +
      (p.deposit !== '0' ? '\nDepozit klubda qoldi: ' + formatSum(p.deposit) : '')
    );
  },
};

const endTitle: Record<SessionEndReasonValue, string> = {
  [SessionEndReason.UserRequest]: '✅ Sessiya tugatildi',
  [SessionEndReason.AgentRequest]: '✅ Sessiya tugatildi',
  [SessionEndReason.NoBalance]: '⛔ Balans tugadi — sessiya yopildi',
  [SessionEndReason.AgentOffline]: '⚠️ Kompyuter bilan aloqa uzildi — sessiya yopildi',
  [SessionEndReason.ClubBlocked]: "Klub faoliyati to'xtatilgan — sessiya yopildi",
  [SessionEndReason.Admin]: 'Sessiya administrator tomonidan yopildi',
  [SessionEndReason.PrepaidOver]: "⏱ Oldindan to'langan vaqt tugadi",
};
