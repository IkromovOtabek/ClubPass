# ClubPass — dizayn uchun loyiha tavsifi (ChatGPT / dizayner uchun)

> **ChatGPT'ga so'rov namunasi:**
> "Quyida ClubPass loyihasining to'liq tavsifi va barcha sahifalari keltirilgan. Har bir sahifa uchun zamonaviy, tiniq UI dizayn taklif qil: layout (qaysi blok qayerda), komponentlar, ranglar, holatlar (bo'sh / yuklanmoqda / xato), mobil va desktop ko'rinish. Avval umumiy dizayn tizimini (ranglar, shrift, tugmalar, kartalar) ber, keyin sahifama-sahifa. Barcha UI matnlari o'zbek tilida (lotin) qolsin."

---

## 1. Loyiha nima?

**ClubPass** — kompyuter (gaming) klublari uchun ekosistema. Uchta foydalanuvchi interfeysi bor:

| Interfeys                             | Kim ishlatadi                     | Platforma                   |
| ------------------------------------- | --------------------------------- | --------------------------- |
| **Mijoz ilovasi** (Telegram Mini App) | O'yinchi (mijoz)                  | Telefon, Telegram ichida    |
| **Admin panel**                       | Klub egasi, administrator, kassir | Brauzer (desktop, planshet) |
| **PC Agent** (kompyuter ekrani)       | O'yinchi klubdagi kompyuterda     | Windows, to'liq ekran       |

**Asosiy oqim:**

1. Klubdagi kompyuter qulflangan, ekranda **PC raqami + QR kod**.
2. Mijoz Telegram'dagi ClubPass ilovasi orqali QR'ni skanerlaydi → "Boshlash" → kompyuter ochiladi.
3. O'yin vaqti uchun pul mijozning **ichki hamyonidan daqiqa bo'yicha** yechiladi.
4. Hamyon **Click / Payme** orqali yoki klub kassasida naqd to'ldiriladi.
5. Kompyuterda oddiy Windows emas — **ClubPass o'yin ish stoli** (faqat klub ruxsat bergan o'yinlar) + o'ng burchakda doimiy panel (vaqt, balans, buyurtma, "Chiqish").
6. Mijoz o'rnidan **bar buyurtmasi** (ovqat/ichimlik) beradi — admin panelda qabul qilinadi.
7. Naqd to'laydigan mijoz uchun admin PC'ni o'zi ochadi; smena yopilganda **kassa jami** hisoblanadi.

Bitta mijoz akkaunti barcha hamkor klublarda ishlaydi. Pul birligi — so'm.

**Rollar (admin panel):** Egasi (OWNER), Administrator (ADMIN), Kassir (CASHIER). "Hisobotlar" sahifasi faqat Egasi va Administratorga ko'rinadi; klub sozlamalari va PIN'ni faqat Egasi o'zgartiradi.

---

## 2. Hozirgi dizayn tizimi (o'zgartirish mumkin)

- **Shrift:** Manrope (variable), raqamlar uchun tabular-nums.
- **Admin panel ranglari (yorug'):** fon `#f5f7fb`, karta `#ffffff`, matn `#0b1220`, ikkinchi darajali matn `#5f6b7e`, chegara `#e4e8f0`, asosiy (primary) `#4f5bff`, muvaffaqiyat `#12b76a`, ogohlantirish `#f79009`, xavf `#f04438`.
- **Qorong'i rejim:** fon `#0a0e17`, karta `#121826`, primary `#6b75ff`. Tizim sozlamasiga qarab avtomatik.
- **Admin texnologiya:** Next.js + Tailwind + shadcn/ui uslubidagi komponentlar, ikonkalar — lucide.
- **Mini App:** Telegram tema ranglarini oladi (foydalanuvchining Telegram mavzusi — yorug'/qorong'i), Telegram'ning pastki **MainButton** va **BackButton**'idan foydalanadi.
- **Agent:** WPF, to'liq ekran, qorong'i "gaming" uslub.

**PC holatlari (rang kodi kerak):** Oflayn · Bo'sh · Band · Texnik rejim.

---

## 3. Admin panel (brauzer)

**Umumiy layout:** chap tomonda sidebar (logo "ClubPass — Klub boshqaruvi", menyu, pastda foydalanuvchi + rol + "Chiqish"), yuqorida real vaqt indikatori ("Real vaqt" / "Aloqa yo'q"). Kontent to'liq kenglikda. Ma'lumotlar real vaqtda (WebSocket) yangilanadi. Yangi buyurtma kelganda toast + ovozli xabar.

### 3.1 `/login` — Kirish

- Sarlavha: "Admin panelga kirish"
- Maydonlar: Login, Parol; tugma "Kirish"
- Xato: "Login yoki parol noto'g'ri"

### 3.2 `/hall` — Zal (asosiy ish sahifasi)

- Kompyuterlar **zonalar bo'yicha** guruhlangan (masalan: "Standart", "VIP"), har zona sarlavhasida "N ta PC".
- Yuqorida kassa smenasi holati haqida ogohlantirish: "Kassa smenasi ochilmagan — naqd sessiya uchun avval smenani oching."
- **PC kartasi** (`PC #5`):
  - Holat belgisi: Oflayn / Bo'sh / Band / Texnik rejim; "Agent o'rnatilmagan" holati.
  - Band bo'lsa: to'lov turi (Hamyon / Naqd), o'tgan daqiqalar, "Yechildi" yoki "To'lanadi" summasi, "Oldindan: 60 daqiqa" yoki "'Chiqish'gacha".
  - Amallar: "Naqd ochish", "Sessiyani yopish", "Majburan qulflash", "Sessiyasiz ochish", "Qulflash", "Qayta yuklash", "Texnik rejim" / "Texnik rejimdan chiqarish".
- **Dialog "PC #5 — naqd sessiya":** "Oldindan kelishilgan vaqt (daqiqa)" (ixtiyoriy) + izoh, tugma "Ochish".
- **Tasdiqlash dialoglari:** yopish, majburan qulflash, sessiyasiz ochish, qayta yuklash.
- **Natija dialogi "Sessiya yopildi":** "PC #5 · 47 daqiqa", "Mijozdan olinadigan naqd: 23 500 so'm" yoki "Hamyondan yechildi: ...".
- Bo'sh holat: "Kompyuterlar qo'shilmagan. Sozlamalar → Kompyuterlar".

### 3.3 `/orders` — Buyurtmalar (bar)

- Tablar: **Faol** / **Tarix**.
- Buyurtma kartasi: PC raqami, mahsulotlar ro'yxati (nom × soni), jami, to'lov turi (Hamyondan / Naqd), "To'langan" / "To'lanmagan", izoh, vaqt.
- Holatlar: Yangi → Tayyorlanmoqda → Yetkazildi; yoki Bekor qilingan.
- Amallar: "Qabul qilish", "Yetkazildi", "Naqd to'landi", "Bekor qilish" (sabab ixtiyoriy; hamyondan bo'lsa pul qaytadi).
- "Ovozli xabar" yoqish/o'chirish; yangi buyurtmada alert "Yangi buyurtma: PC #3".

### 3.4 `/cash` — Kassa

- **Kassa smenasi kartasi:**
  - Yopiq: "Smena ochilmagan", "Boshlang'ich naqd (so'm)", tugma "Smenani ochish".
  - Ochiq: "Ochilgan: 09:00", hisob qatorlari — Boshlang'ich naqd, Naqd sessiyalar (N), Naqd buyurtmalar (N), Naqd to'ldirishlar, **Kutilgan naqd**; ma'lumot uchun hamyondan to'langan buyurtmalar.
  - Yopish: "Kassada sanalgan naqd", "Izoh" → Sanalgan / **Farq** ko'rsatiladi. To'siqlar: "ochiq naqd sessiyalar — N, to'lanmagan naqd buyurtmalar — N".
- **Mijoz hisobini to'ldirish (naqd):** qidiruv (telefon, Telegram ID yoki ism) → mijoz kartasi (ism, telefon, "Balans: ...") → "Summa (so'm)" → "To'ldirish" (tasdiqlash dialogi). Smena yopiq bo'lsa bloklanadi.
- **Smenalar tarixi jadvali:** Ochilgan, Yopilgan, Kutilgan, Sanalgan, Farq (ochiq smena — "ochiq").

### 3.5 `/sessions` — Sessiyalar

- Filtrlar (sana oralig'i, holat) + "Ko'proq" (pagination).
- Jadval ustunlari: PC, Mijoz (yoki "Naqd (admin: Ali)"), To'lov, Boshlandi, Tugadi, Daqiqa, Summa, Holat (Faol / Yakunlangan / Majburan yopilgan).
- Yopilish sababi: Mijoz yopdi, Kompyuterdan "Chiqish", Balans tugadi, To'langan vaqt tugadi, Aloqa uzildi, Administrator.

### 3.6 `/reports` — Hisobotlar (Egasi, Admin)

- Davr tanlash: Bugun / 7 kun / 30 kun / ixtiyoriy (Dan–Gacha).
- **KPI kartalar:** Daromad (sessiyalar + bar), Sessiyalar, Bar, Naqd to'ldirishlar ("Daromad emas — mijoz hamyoniga o'tadi"), PC bandligi ("3 / 12 ta PC").
- **Kunlik daromad** jadvali/grafigi: Sana, Sessiya (hamyon), Sessiya (naqd), Bar (hamyon), Bar (naqd), Jami.
- **PC'lar bo'yicha bandlik** (har PC uchun foiz/bar).
- **Top mijozlar:** Mijoz, Sessiyalar, Vaqt, Sarfladi.

### 3.7 `/games` — O'yinlar katalogi

- Izoh: "Mijoz kompyuterida faqat shu ro'yxatdagi faol o'yinlar ko'rinadi."
- Ro'yxat (ikonka, nom, .exe yo'li, faol/nofaol, tartib), "O'yin qo'shish".
- Forma: Nomi, .exe yo'li (masalan `C:\Games\CS2\cs2.exe`), Parametrlar, Ikonka URL, Tartib, Faol.

### 3.8 `/menu` — Bar menyusi

- Kategoriyalar (masalan: Ichimliklar, Fast-food) va ichida mahsulotlar (rasm, nom, narx, faol).
- Tugmalar: "Kategoriya qo'shish", "Mahsulot qo'shish"; tahrirlash/o'chirish.
- Mahsulot formasi: Kategoriya, Nomi, Narx (so'm), Rasm URL, Tartib, Faol.

### 3.9 `/settings` — Sozlamalar

Bo'limlar (bitta sahifada kartalar):

- **Klub:** Klub nomi, Manzil, Vaqt mintaqasi.
- **Texnik rejim PIN kodi:** "PIN o'rnatilgan / o'rnatilmagan", Yangi PIN (4–8 raqam), "PIN'ni o'chirish". (Faqat egasi.)
- **Zonalar:** nom, "N ta PC · N ta tarif", qo'shish/tahrirlash/o'chirish.
- **Tariflar:** Zona, Nomi, Soatiga (so'm), Amal qilish vaqti (Kun bo'yi yoki SS:DD – SS:DD, masalan tungi tarif), Faol.
- **Kompyuterlar:** Raqami, Zona, holat, "Agent o'rnatilmagan"; "Kompyuter qo'shish"; "Agentni ro'yxatdan o'tkazish" → katta **Ulanish kodi** + muddat va buyruq ko'rsatmasi.

---

## 4. Mijoz ilovasi — Telegram Mini App (telefon)

Telefon ekrani (~380px), Telegram temasiga moslashadi. Pastki navigatsiya: **Bosh sahifa · Hamyon · Tarix**. Asosiy harakat — Telegram'ning pastki MainButton'i.

### 4.1 Bosh sahifa (`home`)

- "Salom, Otabek!", katta **Balans** kartasi.
- Sessiya yo'q: "Kompyuterni ochish uchun ekrandagi QR kodni skanerlang", katta tugma **"QR kodni skanerlash"** ("Kompyuter ekranidagi QR kod").
- **Faol sessiya** bo'lsa: PC raqami, O'tgan vaqt (jonli taymer), "Balans yetadi ~45 daq", Sarflandi, Narx ("250 so'm / daq"), tugma **"Sessiyani tugatish"** (tasdiqlash: "Kompyuter qulflanadi").

### 4.2 Kompyuterni ochish (`start`, QR skanerlangandan keyin)

- Sarlavha "Kompyuterni ochish", **PC #5**, Zona, Tarif, Soatiga / Daqiqasiga narx, Balansingiz, "Boshlash uchun kamida ...".
- Tugma **"Boshlash"** → "Kompyuter ochildi! Yaxshi o'yin".
- Xato/to'siq holatlari: QR eskirgan, QR noto'g'ri, Kompyuter tarmoqqa ulanmagan, Kompyuter band, Tarif yo'q, Allaqachon faol sessiya bor ("Faol sessiyaga o'tish"), Balans yetarli emas ("Hamyonni to'ldirish").

### 4.3 Hamyon (`wallet`)

- Balans + tugma "To'ldirish".
- Telefon ulanmagan bo'lsa: "Balansni to'ldirish uchun telefon raqamingizni ulashing" → "Raqamni ulashish".
- **To'ldirish oynasi:** To'lov usuli (Click / Payme logolari), tezkor summalar (chiplar) + "Boshqa summa", chegaralar ("5 000 – 1 000 000"), tugma "50 000 so'm to'lash". Holatlar: to'lov kutilmoqda, qabul qilindi (+summa), bekor qilindi. Onlayn to'lov ulanmagan bo'lsa — "Klub kassasida to'ldiring".
- **Amallar tarixi:** To'ldirish, O'yin vaqti, Qaytarildi, Kassa, Bar buyurtmasi, To'lov bekor qilindi (+/− summa, sana).

### 4.4 Tarix (`history`)

- Sessiyalar ro'yxati: klub/PC, sana, davomiylik ("47 daq"), summa, "Davom etmoqda" yoki yopilish sababi (Siz tugatdingiz, Balans tugadi, ...).

**Bot:** Telegram bot xabarnomalar yuboradi (sessiya boshlandi/tugadi, balans kam, to'lov qabul qilindi) va Mini App'ni ochadi.

---

## 5. PC Agent — klub kompyuteri ekrani (Windows, to'liq ekran)

### 5.1 Qulf ekrani (LockWindow)

- Katta "Kompyuter #5", katta **QR kod**, matn "Telegram orqali QR kodni skanerlang" + qo'shimcha izoh.
- Holatlar: "Serverga ulanmoqda…", "Server bilan aloqa yo'q — ulanmoqda…", "QR kod tayyorlanmoqda…", **Texnik xizmat** ("Kompyuter vaqtincha ishlamaydi. Administratorga murojaat qiling.").
- Sessiya tugagandan keyin xabar: "Sessiya tugatildi", "Balans tugadi — sessiya yopildi", "Administrator sessiyani yopdi", "To'langan vaqt tugadi", "Aloqa uzilgani sababli sessiya yopildi".
- Yashirin kirish: **Texnik rejim PIN oynasi** ("Administrator PIN kodi:", Kirish / Bekor qilish; "PIN noto'g'ri", "Juda ko'p urinish — 5 daqiqadan keyin").

### 5.2 O'yin ish stoli (LauncherWindow)

- Sarlavha "O'yinlar", o'yinlar plitkalari (ikonka + nom), bosilganda o'yin ochiladi.
- Bo'sh: "O'yinlar ro'yxati hali kiritilmagan". Xato: "CS2 bu kompyuterda o'rnatilmagan. Administratorga murojaat qiling."
- Texnik rejimda: "Windows ish stoli (Explorer)" tugmasi.

### 5.3 Sessiya paneli (SessionWindow — o'ng burchakda doimiy, kichik)

- "PC #5", **Foydalanildi** (vaqt), **Hisobingizda** (balans) yoki **To'lanadi (naqd)**, "Taxminan 45 daqiqa".
- Ogohlantirish: "Balans 5 daqiqaga yetadi. Telegram'da to'ldiring.", "Aloqa yo'q — 14:32 gacha ishlaydi".
- Belgilar: "Administrator ochgan", "Texnik rejim".
- Tugmalar: **Buyurtma**, **Chiqish** (tasdiqlash: "Sessiya yopiladi ... kompyuter qulflanadi").
- **Buyurtma oynasi** (panel kengayadi): menyu kategoriyalari, mahsulotlar (rasm, nom, narx, +/−), "Jami:", to'lov: "Hisobdan" / "Naqd (joyida)", "Buyurtma berish" → "Buyurtma qabul qilindi — olib kelishadi". "Buyurtmalarim" — holatlar: Yuborildi, Tayyorlanmoqda, Yetkazildi, Bekor qilindi.

---

## 6. Dizayndan kutilayotgan narsalar

1. Umumiy dizayn tizimi: ranglar (yorug' + qorong'i), shrift o'lchamlari, tugmalar, kartalar, jadvallar, dialoglar, toast, status badge'lar (PC holatlari, buyurtma holatlari).
2. Admin panel: har bir sahifa (3.1–3.9) desktop + planshet; "Zal" sahifasi eng muhim — bir qarashda qaysi PC band/bo'sh/oflayn ekanini ko'rsatishi kerak.
3. Mini App: 4.1–4.4 telefon ekranlari, Telegram MainButton bilan.
4. Agent: qulf ekrani (1920×1080), o'yin ish stoli, o'ng burchakdagi sessiya paneli va buyurtma oynasi — "gaming" uslubda, uzoqdan ham o'qiladigan.
5. Har bir ekran uchun holatlar: bo'sh, yuklanmoqda, xato, oflayn.
