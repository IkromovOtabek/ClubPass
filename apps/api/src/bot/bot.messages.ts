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
};

const endTitle: Record<SessionEndReasonValue, string> = {
  [SessionEndReason.UserRequest]: '✅ Sessiya tugatildi',
  [SessionEndReason.AgentRequest]: '✅ Sessiya tugatildi',
  [SessionEndReason.NoBalance]: '⛔ Balans tugadi — sessiya yopildi',
  [SessionEndReason.AgentOffline]: '⚠️ Kompyuter bilan aloqa uzildi — sessiya yopildi',
  [SessionEndReason.Admin]: 'Sessiya administrator tomonidan yopildi',
  [SessionEndReason.PrepaidOver]: "⏱ Oldindan to'langan vaqt tugadi",
};
