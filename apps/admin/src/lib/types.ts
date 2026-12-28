// API javoblari (pul — tiyin satri, sana — ISO satr)
export type {
  AgentDownloadInfo,
  OrderView,
  PcHealthPayload,
  PcStatusPayload,
  SessionUpdatedPayload,
} from '@clubpass/shared';
import type { PcHealthPayload, PcIssue } from '@clubpass/shared';
export type PcHealth = PcHealthPayload['health'];

export type StaffRole = 'OWNER' | 'ADMIN' | 'CASHIER';
export type PcStatus = 'OFFLINE' | 'IDLE' | 'IN_USE' | 'MAINTENANCE';
export type PayMode = 'WALLET' | 'CASH';
import type { PcSecurity } from '@clubpass/shared';

export type SessionStatus = 'ACTIVE' | 'ENDED' | 'FORCE_ENDED';

export interface Club {
  id: string;
  name: string;
  address: string | null;
  timezone: string;
  commissionBps: number;
  hasAgentPin: boolean;
  /** Kompyuter ekrani foni: tayyor fon kaliti yoki https havola; null — standart */
  pcBackground: string | null;
  /** Kompyuter ekrani shabloni (PC_THEMES); null — neon */
  pcTheme: string | null;
  /** Tema moslamalari (pcThemeOptionsSchema); null — tema o'z holicha */
  pcThemeOptions: unknown;
  /** Mini App broni depoziti, daqiqa */
  bookingDepositMinutes: number;
  /** Keshbek, bazis punkt (500 = 5%) */
  cashbackBps: number;
  /** Tug'ilgan kun bonusi, tiyin */
  birthdayBonus: string;
  role: StaffRole;
  status: ClubStatus;
  trialEndsAt: string | null;
  accessState: ClubAccessState;
  /** Bulutda: klub glavniydan boshqariladi, panel faqat ko'radi */
  glavniyLinkedAt: string | null;
  /** Egasi va administratorlar uchun 2FA majburiy */
  require2fa: boolean;
  /** Naqd summani yaxlitlash qadami, tiyin (0 — yo'q) */
  cashRounding: string;
  /** Doimiy mijoz chegirmasi */
  discountTiers: { hours: number; pct: number }[] | null;
  /** Mijoz kompyuterlari xavfsizlik siyosati */
  pcSecurity: PcSecurity;
  /** Shu klubda 2FA majburiy, lekin joriy xodimda yoqilmagan — panel sozlash ekranini ko'rsatadi */
  twoFactorSetupRequired: boolean;
}

export type ClubStatus = 'TRIAL' | 'ACTIVE' | 'SUSPENDED';
export type ClubAccessState = ClubStatus | 'TRIAL_EXPIRED';

export interface Me {
  id: string;
  login: string | null;
  firstName: string | null;
  isSuperAdmin: boolean;
  twoFactorEnabled: boolean;
  hasPin: boolean;
}

export interface ClubStatsView {
  pcs: { total: number; online: number; inUse: number };
  activeSessions: number;
  /** tiyin */
  revenue: string;
  sessions: number;
}

/** Filiallar dashboard'i: bugungi ko'rsatkichlar */
export interface BranchOverview {
  id: string;
  name: string;
  address: string | null;
  timezone: string;
  role: StaffRole;
  status: ClubStatus;
  trialEndsAt: string | null;
  accessState: ClubAccessState;
  today: ClubStatsView;
}

export interface PlatformClub {
  id: string;
  name: string;
  address: string | null;
  status: ClubStatus;
  trialEndsAt: string | null;
  contactPhone: string | null;
  platformNote: string | null;
  hosting: 'ONLINE' | 'OFFLINE' | 'GLAVNIY';
  localServerId: string | null;
  licenseExpiresAt: string | null;
  commissionBps: number;
  walletFundingBalance: string;
  createdAt: string;
  owner: { id: string; login: string | null; firstName: string | null };
  accessState: ClubAccessState;
  /** Oxirgi 30 kun */
  stats: ClubStatsView;
  commission: string;
}

export interface PlatformStats {
  clubs: { total: number } & Record<ClubAccessState, number>;
  pcs: { total: number; online: number };
  activeSessions: number;
  windowDays: number;
  revenue: string;
  commission: string;
}

export type PlatformAttention = 'NO_PCS' | 'ALL_OFFLINE' | 'NO_SESSIONS' | 'TRIAL_EXPIRED';

export interface PlatformDashboard {
  days: number;
  timeZone: string;
  daily: { date: string; revenue: string; commission: string; newClubs: number }[];
  trialsEnding: {
    id: string;
    name: string;
    trialEndsAt: string;
    contactPhone: string | null;
    owner: { login: string | null; firstName: string | null };
  }[];
  attention: { id: string; name: string; reasons: PlatformAttention[] }[];
  topClubs: ({ id: string; name: string } & ClubStatsView)[];
}

export interface PlatformStaffView {
  userId: string;
  login: string | null;
  firstName: string | null;
  role: StaffRole;
  isSuperAdmin: boolean;
  twoFactorEnabled: boolean;
  locked: boolean;
  since: string;
}

export interface PlatformClubDetail {
  id: string;
  name: string;
  address: string | null;
  timezone: string;
  status: ClubStatus;
  trialEndsAt: string | null;
  contactPhone: string | null;
  platformNote: string | null;
  commissionBps: number;
  walletFundingBalance: string;
  require2fa: boolean;
  createdAt: string;
  accessState: ClubAccessState;
  zones: number;
  customers: number;
  lastSessionAt: string | null;
  staff: PlatformStaffView[];
  branches: { id: string; name: string; accessState: ClubAccessState }[];
  pcs: ClubStatsView['pcs'] & {
    outdated: number;
    withIssues: number;
    latestVersion: string | null;
    versions: { version: string; count: number }[];
  };
  stats: ClubStatsView;
  settlement: { gross: string; commission: string; payable: string };
  platformActions: {
    seq: string;
    action: string;
    reason: string | null;
    createdAt: string;
    actor: { login: string | null; firstName: string | null } | null;
  }[];
}

export type PlatformSecurityAction = 'resetPassword' | 'disable2fa' | 'logout' | 'unlock';

export interface PlatformFinance {
  from: string;
  to: string;
  totals: { gross: string; commission: string; payable: string; historicalGross: string };
  payments: { provider: 'CLICK' | 'PAYME' | 'CASH'; count: number; amount: string }[];
  clubs: {
    id: string;
    name: string;
    accessState: ClubAccessState;
    commissionBps: number;
    walletFundingBalance: string;
    gross: string;
    commission: string;
    payable: string;
    historicalGross: string;
  }[];
}

export type PlatformPaymentStatus = 'PENDING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';

export interface PlatformPayment {
  id: string;
  seq: number;
  provider: 'CLICK' | 'PAYME' | 'CASH';
  amount: string;
  status: PlatformPaymentStatus;
  externalId: string | null;
  createdAt: string;
  performedAt: string | null;
  cancelledAt: string | null;
  user: { id: string; firstName: string | null; phone: string | null; telegramId: string | null };
  club: { id: string; name: string } | null;
}

export interface PlatformPaymentsPage {
  items: PlatformPayment[];
  nextCursor: number | null;
}

export interface PlatformPc {
  id: string;
  number: number;
  status: PcStatus;
  hostname: string | null;
  localIp: string | null;
  publicIp: string | null;
  agentVersion: string | null;
  lastSeenAt: string | null;
  healthAt: string | null;
  hardware: { cpu?: string; gpu?: string; ramGb?: number; osVersion?: string } | null;
  club: { id: string; name: string };
  online: boolean;
  outdated: boolean;
  issues: PcIssue[];
  update: {
    version: string;
    state: 'WAITING' | 'DOWNLOADING' | 'INSTALLING' | 'FAILED';
    error: string | null;
    at: string;
  } | null;
}

export interface PlatformPcs {
  latestVersion: string | null;
  summary: { total: number; online: number; outdated: number; withIssues: number };
  versions: { version: string; count: number }[];
  pcs: PlatformPc[];
  limit: number;
}

export interface PlatformAuditEntry {
  seq: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  data: unknown;
  reason: string | null;
  ip: string | null;
  suspicious: boolean;
  createdAt: string;
  club: { id: string; name: string } | null;
  actor: {
    id: string;
    login: string | null;
    firstName: string | null;
    isSuperAdmin: boolean;
  } | null;
}

export interface PlatformAuditPage {
  items: PlatformAuditEntry[];
  nextCursor: string | null;
}

export interface Zone {
  id: string;
  name: string;
  _count: { pcs: number; tariffs: number };
}

export interface Tariff {
  id: string;
  zoneId: string;
  name: string;
  pricePerHour: string;
  activeFromMin: number | null;
  activeToMin: number | null;
  /** Hafta kunlari bitmaskasi (Du=1 … Ya=64); null — har kuni */
  weekdays: number | null;
  isActive: boolean;
}

export interface Package {
  id: string;
  zoneId: string;
  name: string;
  /** tiyin */
  price: string;
  durationMin: number | null;
  endsAtMin: number | null;
  availableFromMin: number | null;
  availableToMin: number | null;
  isActive: boolean;
  sortOrder: number;
}

export interface Pc {
  id: string;
  zoneId: string;
  number: number;
  status: PcStatus;
  lastSeenAt: string | null;
  hasAgent: boolean;
  /** Agent hozir serverga ulanganmi */
  online?: boolean;
  /** Wake-on-LAN uchun */
  macAddress: string | null;
  /** Aqlli rozetka (Tuya qurilma ID'si) — yoniq PC'siz yoqish uchun */
  plugDeviceId?: string | null;
  /** Agentning oxirgi holati (agent.health) */
  health: PcHealth | null;
  healthAt: string | null;
  /** Agent yuborgan ma'lumot (agent.info) */
  hostname: string | null;
  localIp: string | null;
  connectionType: NetConnectionType | null;
  linkSpeedMbps: number | null;
  agentVersion: string | null;
  hardware: DeviceHardware | null;
  hardwareAt: string | null;
  /** Protsessor/videokarta/RAM o'zgargan payt (ko'rib chiqilmaguncha) */
  hardwareChangedAt: string | null;
  /** Zal xaritasidagi katak; null — joylanmagan */
  mapX: number | null;
  mapY: number | null;
}

export type NetConnectionType = 'ETHERNET' | 'WIFI' | 'OTHER' | 'UNKNOWN';

export interface DeviceHardware {
  osVersion?: string;
  cpu?: string;
  ramGb?: number;
  gpu?: string;
  diskGb?: number;
}

export type EnrollmentStatus = 'UNCLAIMED' | 'PENDING' | 'APPROVED' | 'REJECTED';

export interface Enrollment {
  id: string;
  status: EnrollmentStatus;
  hostname: string;
  macAddress: string | null;
  localIp: string | null;
  publicIp: string | null;
  connectionType: NetConnectionType;
  linkSpeedMbps: number | null;
  agentVersion: string | null;
  hardware: DeviceHardware | null;
  pcId: string | null;
  tokenId: string | null;
  decidedAt: string | null;
  lastSeenAt: string;
  createdAt: string;
  /** ADMIN — siz bilan bir tarmoqda; CLUB — klub kompyuterlari bilan; OTHER — boshqa tarmoq */
  network: 'ADMIN' | 'CLUB' | 'OTHER' | null;
}

export interface EnrollToken {
  id: string;
  tokenPrefix: string;
  expiresAt: string;
  usedCount: number;
  createdAt: string;
}

export interface LanDevice {
  id: string;
  ip: string;
  mac: string;
  hostname: string | null;
  lastSeenAt: string;
  pcId: string | null;
  pcNumber: number | null;
  kind: 'PC' | 'ENROLLMENT' | 'UNKNOWN';
}

export interface AdminSession {
  id: string;
  status: SessionStatus;
  payMode: PayMode;
  startedAt: string;
  endedAt: string | null;
  endReason: string | null;
  chargedMinutes: number;
  totalCharged: string;
  pricePerMinute: string;
  prepaidMinutes: number | null;
  prepaidAmount: string | null;
  packageName: string | null;
  /** Pauzada bo'lsa — qachondan */
  pausedAt: string | null;
  /** Jami pauza vaqti, ms */
  pausedMs: number;
  /** Xodim bergan bepul daqiqalar */
  freeMinutes: number;
  /** Bepul (cheksiz) sessiya — har daqiqa 0 so'm */
  isFree: boolean;
  /** Qo'shimcha to'lovlar (jarima), tiyin */
  penaltyTotal: string;
  pc: { id: string; number: number };
  /** Bepul sessiya tarifsiz zonada ochilgan bo'lsa — null */
  tariff: { name: string } | null;
  user: { id: string; firstName: string | null; phone: string | null } | null;
  openedBy: string | null;
  orderCount: number;
}

export interface Shift {
  id: string;
  openedAt: string;
  closedAt: string | null;
  note: string | null;
  openingCash: string;
  cashSessions: string;
  cashSessionCount: number;
  activeCashSessions: number;
  cashOrders: string;
  cashOrderCount: number;
  unpaidCashOrders: number;
  cashTopups: string;
  walletOrders: string;
  /** Kassaga qo'shilgan / olingan naqd */
  deposits: string;
  withdrawals: string;
  expectedCash: string;
  countedCash: string | null;
  difference: string | null;
}

export interface Customer {
  id: string;
  firstName: string | null;
  phone: string | null;
  telegramId: string | null;
  balance: string;
  bonusBalance: string;
}

export interface PromoCode {
  id: string;
  code: string;
  /** tiyin */
  amount: string;
  maxUses: number | null;
  usedCount: number;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface TopupResult {
  paymentId: string;
  amount: string;
  customer: Customer;
}

export interface Game {
  id: string;
  name: string;
  exePath: string;
  args: string | null;
  iconUrl: string | null;
  groupName: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  price: string;
  photoUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  /** Ombor qoldig'i; null — hisoblanmaydi (combo'da doim null) */
  stock: number | null;
  lowStockAt: number | null;
  /** Combo tarkibi; bo'sh — oddiy mahsulot */
  components: {
    id: string;
    itemId: string;
    qty: number;
    item: { id: string; name: string; stock: number | null };
  }[];
}

export interface StockMovement {
  id: string;
  menuItemId: string;
  delta: number;
  reason: 'RECEIPT' | 'ADJUST' | 'ORDER' | 'CANCEL';
  stockAfter: number;
  note: string | null;
  createdAt: string;
  menuItem: { name: string };
}

export interface MenuCategory {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  items: MenuItem[];
}

interface Money {
  walletSessions: string;
  cashSessions: string;
  walletOrders: string;
  cashOrders: string;
  cashTopups: string;
  revenue: string;
  sessionCount: number;
}

export interface Report {
  from: string;
  to: string;
  timezone: string;
  days: (Money & { date: string })[];
  /** Soat bo'yicha (0–23, klub vaqti), oraliqdagi kunlar yig'indisi */
  hours: { hour: number; sessions: string; orders: string; revenue: string }[];
  totals: Money;
  occupancy: {
    percent: number;
    busyMinutes: number;
    rangeMinutes: number;
    pcCount: number;
    pcs: { pcId: string; number: number; busyMinutes: number; percent: number }[];
  };
  topCustomers: {
    userId: string;
    firstName: string | null;
    phone: string | null;
    sessions: number;
    minutes: number;
    total: string;
  }[];
}

export type BookingStatus = 'BOOKED' | 'STARTED' | 'CANCELLED' | 'NO_SHOW';

export interface Booking {
  id: string;
  clubId: string;
  pcId: string;
  userId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  /** tiyin */
  deposit: string;
  sessionId: string | null;
  cancelReason: string | null;
  pc: { id: string; number: number; zone: { id: string; name: string } };
  user?: { id: string; firstName: string | null; phone: string | null } | null;
  createdBy?: { login: string | null } | null;
}

export interface AccessCodeView {
  id: string;
  kind: 'WALLET' | 'CASH';
  userId: string | null;
  prepaidMinutes: number | null;
  prepaidAmount: string | null;
  packageId: string | null;
  expiresAt: string;
  createdAt: string;
}

/** Yaratilgan kod — kodning o'zi faqat shu javobda */
export interface AccessCodeCreated {
  id: string;
  code: string;
  kind: 'WALLET' | 'CASH';
  expiresAt: string;
}

export interface ClubNews {
  id: string;
  clubId: string;
  title: string;
  body: string;
  imageUrl: string | null;
  pinned: boolean;
  publishedAt: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface PcBanner {
  id: string;
  clubId: string;
  kind: 'GAME' | 'PROMO';
  gameId: string | null;
  title: string | null;
  body: string | null;
  buttonText: string | null;
  imageUrl: string | null;
  onLauncher: boolean;
  onLock: boolean;
  isActive: boolean;
  sortOrder: number;
  startsAt: string | null;
  endsAt: string | null;
  /** asset:<uuid> MP4 */
  videoUrl: string | null;
  game: { id: string; name: string; iconUrl: string | null; isActive: boolean } | null;
}

export interface ChatMessageView {
  id: string;
  sender: 'CUSTOMER' | 'STAFF';
  body: string;
  isCall: boolean;
  createdAt: string;
}

export interface ChatThreadView {
  id: string;
  user: { id: string; firstName: string | null; phone: string | null } | null;
  pc: { id: string; number: number } | null;
  unread: number;
  lastMessageAt: string;
  last: ChatMessageView | null;
}
