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

## Avtomatik yangilanishni yoqish

1. `.env`da (yoki yig'ish muhitida) `DESKTOP_UPDATE_URL=https://download.clubpass.uz/desktop` — statik
   papka (nginx/S3). Manzil yig'ish paytida ilovaga yoziladi (`CLUBPASS_UPDATE_URL` muhit o'zgaruvchisi
   yoki `config.json`dagi `updateUrl` uni almashtiradi).
2. `package.json`dagi `version`ni oshiring va yig'ing.
3. `release/`dagi `latest.yml` + `ClubPass-Admin-Setup-<v>.exe` (+ `.blockmap`) ni (macOS uchun
   `latest-mac.yml` + `.zip`) shu papkaga yuklang. O'rnatilgan ilovalar keyingi tekshiruvda yangilanadi.

macOS'da avtomatik yangilanish faqat **imzolangan** ilovada ishlaydi.

## Imzolash (prod reliz uchun — bu sizning qadamingiz)

Imzo — o'rnatuvchi siz tomondan chiqarilganini tasdiqlovchi raqamli sertifikat. Imzosiz ilova ham ishlaydi,
lekin ogohlantirish chiqadi.

- **Windows:** imzosiz `.exe`da SmartScreen «Noma'lum nashriyotchi» deydi («Batafsil → Baribir ishga
  tushirish»). Kod imzolash sertifikati (OV/EV) olib, yig'ishda `CSC_LINK=<.pfx yo'li>`,
  `CSC_KEY_PASSWORD=<parol>` bering.
- **macOS:** Apple Developer ID sertifikati Keychain'da bo'lsa (yoki `CSC_LINK`/`CSC_NAME`)
  avtomatik imzolanadi; notarizatsiya uchun `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`
  va `mac.notarize` sozlamasi kerak. Imzosiz `.dmg` — o'ng tugma → «Open».

## Tuzilma

- `src/main.ts` — oyna, navigatsiya cheklovi, IPC, tray, avtoyuklash, menyu
- `src/preload.ts` — `window.clubpassDesktop` (panel) va `window.clubpassSetup` (sozlash sahifasi)
- `src/setup/` — server manzili sahifasi (lokal fayl, CSP bilan)
- `src/updater.ts` — avtomatik yangilanish; `src/config.ts` — `config.json`; `src/i18n.ts` — uz/ru matnlar
- `scripts/bundle.mjs` — esbuild bilan `dist/`ga yig'ish (bog'liqliklar bundle ichida, `node_modules` qadoqlanmaydi)
- `electron-builder.config.cjs` — o'rnatuvchilar sozlamasi
