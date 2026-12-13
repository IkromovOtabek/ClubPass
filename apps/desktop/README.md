# ClubPass Admin — desktop ilova

Admin va kassir uchun Windows (asosiy) va macOS ilovasi. Bu **yupqa qobiq** (Electron): admin panelni
(`apps/admin`) sozlangan server manzilidan yuklaydi, panel kodi takrorlanmaydi. Panel yangilansa,
ilova ham avtomatik yangi ko'rinishni oladi.

## Imkoniyatlar

| Imkoniyat             | Qanday ishlaydi                                                                                                                                                                                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server manzili        | Birinchi ochilishda sozlash oynasi (`src/setup`). Keyin tray → «Server manzili…». Sxemasiz yozilsa: lokal manzil (`localhost`, `192.168.*`…) — `http`, boshqasi — `https`. Saqlashdan oldin ulanish tekshiriladi.                                                                                        |
| Avtomatik kirish      | Token panelning `localStorage`ida, Electron doimiy profilida (userData) saqlanadi — qayta ochilganda kirilgan holat saqlanadi.                                                                                                                                                                           |
| Bildirishnomalar      | Panel `window.clubpassDesktop.notify()` ni chaqiradi (`apps/admin/src/lib/desktop.ts`, `realtime.tsx`): yangi buyurtma, admin chaqiruvi, sessiya tugashi (vaqt tugadi / mijoz yakunladi). Oyna fokusda bo'lsa ko'rsatilmaydi (panel toast'i yetarli); Windows'da vazifalar panelidagi tugma miltillaydi. |
| Ovoz                  | Panelning ovozli xabarlari (UzbekVoice / brauzer ovozi) bosishsiz chalinadi (`autoplay-policy`), oyna yashirin bo'lsa ham to'xtamaydi (`backgroundThrottling: false`).                                                                                                                                   |
| Tray                  | Oynani yopish ilovani to'xtatmaydi — tray'da ishlab turadi. Menyu: ochish, sahifani yangilash, server manzili, avtoyuklash, yangilanish, chiqish.                                                                                                                                                        |
| Avtoyuklash           | O'rnatilgan ilova birinchi ishga tushganda yoqiladi (`--hidden` bilan — tray'da ochiladi), tray'dan o'chiriladi.                                                                                                                                                                                         |
| Avtomatik yangilanish | `electron-updater`, generic provider. Har 4 soatda tekshiradi, yuklab oladi va keyingi ishga tushishda o'rnatadi (tray'dan darhol ham mumkin).                                                                                                                                                           |
| Xavfsizlik            | `contextIsolation` + `sandbox`. Boshqa saytlar tizim brauzerida ochiladi. IPC faqat sozlangan origin'dan (bildirishnoma) va lokal sozlash sahifasidan qabul qilinadi; ruxsatlar (bildirishnoma, clipboard) faqat server origin'iga beriladi.                                                             |

## O‘yin kompyuterlarini yoqish

1. Admin panelning kirish sahifasi yoki yon menyusidan **Desktopni yuklash**ni bosing.
   Windows x64 yoki Apple Silicon uchun macOS o‘rnatuvchisini tanlang.
2. Ilovani klubning o‘yin kompyuterlari bilan bir tarmoqdagi admin kompyuteriga o‘rnating.
   Yuklash oynasidagi server manzilini kiriting, tizimga kiring va klubni tanlang.
   Mahalliy tarmoqqa ruxsat bering va ilovani ochiq qoldiring. Tray rejimi ham ishlaydi.
3. PC uchun BIOS va Ethernet adapterida Wake-on-LAN yoqilgan, MAC manzili saqlangan bo‘lsin.
   **Zal → Yoqish** buyrug‘ini Desktop yoki brauzerdan berish mumkin. **Yoqib ochish**
   buyrug‘i agent qayta ulanganda naqd sessiyani ham boshlaydi.

Klubda boshqa agent onlayn bo‘lmasa, API tanlangan klubga ruxsati bor Desktop ilovalariga
`desktop.wake` hodisasini yuboradi. Electron faqat sozlangan panelning asosiy oynasidan MAC
manzilini qabul qiladi. UDP paketlarini mahalliy IPv4 tarmoqlariga 9 va 7-portlar orqali yuboradi.
Tasdiq paket yuborilganini bildiradi. Kompyuter ishga tushganini agent qayta ulanganda tekshiring.

## Buyruqlar

```bash
pnpm --filter @clubpass/desktop start      # dev: yig'ib Electron'da ochadi (pnpm dev'ga kirmaydi)
pnpm --filter @clubpass/desktop dist:win   # Windows o'rnatuvchisi (NSIS .exe, x64) → release/
pnpm --filter @clubpass/desktop dist:mac   # macOS .dmg + .zip (joriy arxitektura) → release/
pnpm --filter @clubpass/desktop icons      # build/*.png ni admin logotipidan qayta chizish
```

Lokal sinov: `pnpm dev` (panel 3100) ishlab turganda `start`, sozlash oynasiga `localhost:3100` kiriting.
Dev rejimida chiqqan bildirishnomalar terminalga `[notify] …` bo'lib ham yoziladi.

`.exe` Mac'da ham yig'iladi (Apple Silicon'da Rosetta kerak emas — `toolsets.nsis: 1.2.1`).
Sozlamalar (`config.json`) joyi: Windows `%APPDATA%\ClubPass Admin`, macOS `~/Library/Application Support/ClubPass Admin`.
Qobiq tili standart o'zbekcha; ruscha uchun `config.json`ga `"locale": "ru"`.

## Yuklab olish va reliz

Joriy o'rnatuvchilar — GitHub'dagi doimiy **`desktop-latest`** relizi (prerelease, repo'ning «Latest»
relizini egallamaydi): https://github.com/IkromovOtabek/ClubPass/releases/tag/desktop-latest
(Windows: `ClubPass-Admin-Setup-<v>.exe`, macOS: `ClubPass-Admin-<v>-arm64.dmg`).

Yangi versiya chiqarish (`gh auth login` qilingan bo'lishi kerak):

```bash
pnpm --filter @clubpass/desktop release -- --bump patch   # yoki minor | major | 1.2.3; --no-mac, --dry-run
```

Skript versiyani oshiradi, `.exe` va `.dmg/.zip`ni yig'adi, relizga yuklaydi (`latest*.yml` — eng oxirida)
va har bir platforma uchun amaldagi manifest versiyasi bilan eng yangi 2 versiyani saqlaydi. So'ng
`package.json`dagi versiyani commit qiling.

Avtomatik yangilanish: o'rnatilgan ilova ishga tushganda va har 4 soatda
`…/releases/download/desktop-latest/latest.yml`ni tekshiradi, yangisini fonda yuklaydi, bildirishnoma
beradi va ilova yopilganda (yoki tray → «Yangilash va qayta ishga tushirish») jim o'rnatadi; sozlamalar
va kirish saqlanadi. Manzilni almashtirish: yig'ishda `DESKTOP_UPDATE_URL`, ishga tushganda
`CLUBPASS_UPDATE_URL` yoki `config.json`dagi `updateUrl` (statik papka — nginx/S3 ham bo'ladi).
GitHub ko'p diapazonli so'rovni qo'llamaydi — differensial yuklash o'rniga to'liq yuklanadi (~120 MB).

macOS uchun sertifikatsiz yig‘ilmada ad-hoc imzo ishlatiladi. Developer ID bilan imzolangunga qadar yangilanishni `.dmg` orqali qo‘lda o‘rnating.

## Jurnal

`<config papkasi>/logs/desktop.log` (1 MB dan keyin `desktop.old.log`): ishga tushish, bildirishnomalar,
yangilanish va sahifa yuklash xatolari. Token/parol yozilmaydi. Muammo bo'lsa shu faylni so'rang.

## Sinov holati (11.12.2026)

- macOS (dev va yig'ilgan `.app`): sozlash, kirish, qayta ochilganda avtomatik kirish, haqiqiy
  «admin chaqirish» hodisasidan bildirishnoma.
- Windows 10 x64 (klub kompyuteri, SSH orqali): jim o'rnatish, sozlash oynasi, panel, sessiya saqlanishi,
  WS orqali bildirishnoma, avtoyuklash yozuvi (`--hidden`), 0.1.0 → 0.1.1 → 0.1.2 avtomatik yangilanish
  (ilova yopilganda jim o'rnatildi), GitHub'dan yuklab o'rnatish, o'chirishda tozalanish.
- Tekshirilmagan: Windows'da bildirishnoma banneri va tray belgisining **ko'rinishi** (sinov SSH
  sessiyasida, ekransiz bo'ldi), macOS avtoyangilanishi (imzo kerak).

## Imzolash (prod reliz uchun — sertifikat sizda bo'lishi kerak)

Imzo — o'rnatuvchi siz tomondan chiqarilganini tasdiqlovchi raqamli sertifikat. Imzosiz ilova ishlaydi,
lekin ogohlantirish chiqadi. Sertifikat bo'lsa, yuqoridagi `release` buyrug'i o'zi imzolaydi.

- **Windows:** imzosiz `.exe`da SmartScreen «Noma'lum nashriyotchi» deydi («Подробнее / Batafsil →
  Baribir ishga tushirish»). Kod imzolash sertifikati (OV yoki EV, kompaniya nomiga) olinadi;
  `.pfx` fayl bo'lsa: `CSC_LINK=<.pfx yo'li> CSC_KEY_PASSWORD=<parol> pnpm … release`. Hozirgi
  sertifikatlar ko'pincha USB-token/bulutda beriladi — unda `win.signtoolOptions.sign` bilan
  sotuvchining imzolash vositasi ulanadi.
- **macOS:** Apple Developer Program (yillik obuna) → «Developer ID Application» sertifikati Keychain'ga.
  Notarizatsiya uchun `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` — shular berilsa
  hardened runtime va notarizatsiya avtomatik yoqiladi (`electron-builder.config.cjs`). Imzosiz `.dmg`:
  o'ng tugma → «Open».

## Tuzilma

- `src/main.ts` — oyna, navigatsiya cheklovi, IPC, tray, avtoyuklash, menyu
- `src/preload.ts` — `window.clubpassDesktop` (panel) va `window.clubpassSetup` (sozlash sahifasi)
- `src/setup/` — server manzili sahifasi (lokal fayl, CSP bilan)
- `src/updater.ts` — avtomatik yangilanish; `src/log.ts` — jurnal; `src/config.ts` — `config.json`; `src/i18n.ts` — uz/ru matnlar
- `scripts/bundle.mjs` — esbuild bilan `dist/`ga yig'ish (bog'liqliklar bundle ichida, `node_modules` qadoqlanmaydi)
- `scripts/release.mjs` — reliz (yig'ish + GitHub `desktop-latest`)
- `electron-builder.config.cjs` — o'rnatuvchilar sozlamasi; `build/installer.nsh` — o'chirishda avtoyuklash yozuvini tozalash
