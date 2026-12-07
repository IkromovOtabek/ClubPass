# ClubPass agenti — Windows va Mac'da ishga tushirish qo'llanmasi

Agent ikki qismdan iborat:

- **Xizmat (ClubPass.Service).** Fonda ishlaydigan Windows dasturi. U server bilan bog'lanib turadi va kompyuterni qulflash yoki ochishni hal qiladi.
- **Qobiq (ClubPass.Shell).** Mijoz ko'radigan ekranlar: qulf ekrani, o'yinlar va o'ng tepadagi panel.

Ikkalasi ham faqat **Windows**'da ishlaydi. Mac'da ularni yig'ish (build) va sinash mumkin. Ekranni Mac'da ko'rishning ikki yo'li bor: brauzerdagi nusxa yoki Windows virtual mashinasi.

| Maqsad                           | Qayerda                                            | Vaqt         |
| -------------------------------- | -------------------------------------------------- | ------------ |
| Dizayn va jarayonni tez ko'rish  | Mac, brauzer (`/pc-preview`)                       | 2 daqiqa     |
| Haqiqiy Windows ilovasini sinash | Mac + Windows virtual mashina (UTM yoki Parallels) | 30–40 daqiqa |
| Klubdagi haqiqiy kompyuter       | Windows PC (x64)                                   | 15 daqiqa    |

---

## 1. Mac: server va brauzerdagi ko'rinish

**1.1. Serverni ishga tushiring.** Bu sizning qadamingiz, bir marta bajariladi:

```bash
cd ~/Desktop/ClubPass
```

```bash
pnpm db:up
```

```bash
pnpm dev
```

`pnpm dev` quyidagilarni ishga tushiradi:

- API: http://localhost:4000
- Admin panel: http://localhost:3100
- Mini App: http://localhost:5173

**1.2. Mijoz kompyuteri ekranini Windows'siz ko'ring.** Brauzerda oching:

- http://localhost:3100/pc-preview?key=dev-agent-pc-3 — yangi Neon ekran: qulf, QR, o'yinlar va panel.
- http://localhost:3100/pc-preview/legacy — eski ko'rinish, taqqoslash uchun.

Rollarni alohida tablarda ochish mumkin: `owner.localhost:3100`, `admin.localhost:3100`, `kassir.localhost:3100`.

**1.3. Agent yadrosini terminalda sinash (ixtiyoriy).** Bu Windows'siz haqiqiy protokol bilan ishlaydi:

```bash
export PATH="$HOME/.dotnet:$PATH"
```

```bash
cd ~/Desktop/ClubPass/apps/agent && dotnet run --project tools/ClubPass.DevAgent -- run --key dev-agent-pc-2
```

Terminalda yozish mumkin bo'lgan buyruqlar:

- `end` — sessiyani tugatish
- `pin 1234` — texnik rejimga kirish
- `exit` — texnik rejimdan chiqish
- `q` — dasturdan chiqish

**1.4. Windows uchun paket yig'ish.** Natija `apps/agent/publish/<arch>` papkasiga tushadi:

```bash
cd ~/Desktop/ClubPass/apps/agent && installer/publish.sh arm64
```

```bash
cd ~/Desktop/ClubPass/apps/agent && installer/publish.sh x64
```

- `arm64` — Mac'dagi Windows virtual mashinasi uchun (M1/M2/M3 Mac'larda Windows ARM ishlaydi).
- `x64` — klubdagi oddiy kompyuterlar uchun.

Tayyor arm64 paket: `~/Desktop/ClubPassAgent-win-arm64.zip`.

---

## 2. Mac + Windows virtual mashina (sinov)

_Virtual mashina (VM)_ — Mac ichida oynada ishlaydigan alohida Windows kompyuter.

### 2.1. Windows'ni o'rnatish (siz)

1. **Parallels Desktop** (pullik, eng oson) yoki **UTM** (bepul) o'rnating.
2. **Windows 11 ARM** o'rnating. Parallels uni o'zi taklif qiladi; UTM'da ISO faylini Microsoft saytidan olasiz.
3. Tarmoq rejimi **Shared** yoki **Bridged** bo'lsin, shunda VM Mac'dagi serverni ko'radi.

### 2.2. Mac manzilini bilish (siz, Mac terminalida)

```bash
ipconfig getifaddr en0
```

Masalan `192.168.1.10` chiqadi. Server manzili shunda `http://192.168.1.10:4000` bo'ladi.

Tekshirish uchun Windows'dagi brauzerda `http://192.168.1.10:4000/health` ni oching — `"status":"ok"` chiqishi kerak.

Agar ochilmasa:

- Mac → System Settings → Network → Firewall: `node` uchun kiruvchi ulanishlarga ruxsat bering.
- Mac'da `pnpm dev` ishlab turganini tekshiring.

### 2.3. Ikkita Windows akkaunti (siz, Windows'da)

- **Administrator akkaunti** — sizniki. O'rnatish va texnik ishlar shu akkauntdan qilinadi.
- **Mijoz akkaunti** — **oddiy foydalanuvchi** (Standard user, administrator emas). Masalan nomi `Client`.

Akkaunt qo'shish yo'li: Settings → Accounts → Other users → Add account → "I don't have this person's sign-in information" → "Add a user without a Microsoft account".

### 2.4. Paketni Windows'ga ko'chirish (siz)

1. `ClubPassAgent-win-arm64.zip` faylini Windows'ga ko'chiring. Parallels'da Mac papkalari umumiy; UTM'da faylni sudrab tashlash yoki umumiy papka ishlatiladi.
2. Faylni o'ng tugma bilan bosing → Properties → **Unblock** belgisini qo'ying → OK.
3. Arxivni oching, masalan `C:\ClubPass-setup\win-arm64\` ga.

### 2.5. Ulanish kodini olish (siz, admin panelda)

1. Admin panel → **Sozlamalar** → kompyuterlar ro'yxati → kerakli PC → **"Agentni ro'yxatdan o'tkazish"**.
2. 8 belgili kod chiqadi. Kod 10 daqiqa amal qiladi va faqat bir marta ishlatiladi.

Shu sahifada **texnik rejim PIN'ini** ham o'rnating. Bu PIN qulf ekranidan administrator sifatida chiqish uchun kerak.

### 2.6. O'rnatish (siz, Windows'da administrator PowerShell'ida)

Start → "PowerShell" → o'ng tugma → **Run as administrator**. Keyin:

```powershell
cd C:\ClubPass-setup\win-arm64
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server http://192.168.1.10:4000 -Code ABCD2345
```

`192.168.1.10` o'rniga Mac manzilingizni, `ABCD2345` o'rniga admin paneldan olingan kodni yozing.

Skript quyidagilarni qiladi:

1. Fayllarni `C:\Program Files\ClubPass` ga ko'chiradi.
2. Kod bilan ro'yxatdan o'tadi. Kalit shifrlangan holda `C:\ProgramData\ClubPass` da saqlanadi.
3. "ClubPass" Windows xizmatini yaratadi va yoqadi.

Admin panelda kompyuter **onlayn** bo'lib qolishi kerak.

### 2.7. Mijoz akkauntiga kirish (siz)

1. Administrator akkauntidan chiqing (Sign out) va **mijoz akkauntiga** kiring.
2. Neon qulf ekrani va QR chiqadi. Keyingi kirishdan boshlab Windows ish stoli o'rniga ClubPass o'yinlar ekrani turadi — bir marta chiqib qayta kiring.
3. Klubda kompyuter yonganda shu akkauntga o'zi kirishi kerak (avtomatik kirish). Buning uchun Microsoft'ning **Sysinternals Autologon** dasturi bilan mijoz akkauntini tanlang. Sinovda bu shart emas.

### 2.8. Sinab ko'rish

**Sessiyani ochish:**

- Telefondagi Mini App bilan QR'ni skanerlang (haqiqiy Telegram sinovi asosiy README'da).
- Yoki admin panel → **Zal** → kompyuter → **naqd sessiya** (Summa, Vaqt yoki Chiqquncha). Buning uchun kassa smenasi ochiq bo'lishi kerak.

**Ochiq ekranda tekshiring:**

- o'yinlar guruhlar bo'yicha chiqadi, sichqoncha ustiga kelganda "▶ Ochish" ko'rinadi;
- o'ng tepadagi panelda vaqt, summa, buyurtma va sozlamalar bor;
- sozlamalar haqiqatan o'zgaradi: ovoz, mikrofon, sichqoncha, yorqinlik, klaviatura tili;
- UZ | RU tugmasi barcha ekranlarda tilni almashtiradi.

**30/20/10 daqiqa ogohlantirishini tekshirish:** kichik summa bilan sessiya oching, masalan 35 daqiqalik. Yoki hamyonni kam to'ldiring (Mac terminalida):

```bash
pnpm --filter @clubpass/api dev:topup -- --tg <telegramId> --sum 5000
```

**"Chiqish" tugmasi:** bosilgach ekran qulflanadi va Windows sozlamalari avvalgi holatiga qaytadi.

**Texnik rejim:** qulf ekranida **Ctrl+Shift+F12** → PIN → "Windows ish stoli (Explorer)" tugmasi chiqadi.

To'liq tekshiruv ro'yxati: [README.md](README.md) → "Tekshiruv ro'yxati".

### 2.9. Yangi versiyani o'rnatish

1. Mac'da yangi paketni yig'ing:

   ```bash
   cd ~/Desktop/ClubPass/apps/agent && installer/publish.sh arm64
   ```

2. Paketni Windows'ga ko'chiring.
3. Administrator akkauntida `install.ps1` ni qayta ishga tushiring. Yangi ulanish kodi kerak bo'ladi.

---

## 3. Klubdagi haqiqiy Windows kompyuter (x64)

Qadamlar 2.3–2.7 bilan bir xil, farqi quyidagilarda:

1. Paketni `installer/publish.sh x64` bilan yig'ing va `publish/win-x64` papkasini kompyuterga ko'chiring.
2. **Server manzili** bulutdagi API bo'ladi (masalan `https://api.klub.uz`). Mac emas.
3. Kompyuterga yoqish/o'chirish va Wake-on-LAN kerak bo'lsa: BIOS'da **Wake-on-LAN** yoqilgan, kompyuter kabel (Ethernet) orqali ulangan bo'lsin. MAC manzil agentdan o'zi keladi.
4. Mijoz akkaunti albatta **oddiy foydalanuvchi** bo'lsin va avtomatik kirish yoqilsin.
5. Ko'p kompyuterga o'rnatish uchun Inno Setup installer bor. Uni Windows'da yig'asiz:

   ```powershell
   powershell -File installer\build.ps1 -Arch x64
   ```

   Natijada `ClubPassAgentSetup-x64.exe` hosil bo'ladi. Jim o'rnatish:

   ```powershell
   ClubPassAgentSetup-x64.exe /VERYSILENT /SERVER=<URL> /CODE=<KOD>
   ```

---

## 4. O'chirish va muammolar

**O'chirish.** Administrator PowerShell'ida, paket papkasidan:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

| Muammo                                            | Yechim                                                                                                                                                          |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Qulf ekranida "ClubPass xizmati bilan aloqa yo'q" | Administrator akkauntida `Get-Service ClubPass` — xizmat `Running` bo'lishi kerak. Ishlamasa: `Start-Service ClubPass`.                                         |
| "Server bilan aloqa yo'q"                         | Windows brauzerida `<server>/health` ochilyaptimi? Mac firewall'ini va `pnpm dev` ishlab turganini tekshiring.                                                  |
| Kod ishlamadi                                     | Kod 10 daqiqa va bir marta amal qiladi — admin paneldan yangisini oling.                                                                                        |
| Qulf ekranidan chiqib bo'lmayapti                 | Ctrl+Shift+F12 → PIN. PIN o'rnatilmagan bo'lsa: Ctrl+Alt+Del → Switch user → administrator akkaunti.                                                            |
| Ovozli ogohlantirish yo'q                         | Signal baribir chalinadi. Ruscha ovoz odatda bor; o'zbekcha uchun Windows'ga turkcha ovoz o'rnating: Settings → Time & language → Speech → Add voices → Türkçe. |
| Fon rasmi chiqmadi                                | Admin → Sozlamalar → fon. Rasm serverdan (`/assets/<id>`) yuklanadi, shuning uchun server manzili to'g'ri bo'lishi kerak.                                       |
| Loglar                                            | Event Viewer → Windows Logs → Application, manba `ClubPass`.                                                                                                    |

---

## Kim nima qiladi

- **Siz:** Windows VM yoki kompyuterni tayyorlash, akkauntlar, paketni ko'chirish, `install.ps1` ni ishga tushirish, admin paneldan kod va PIN olish, ekranni sinash.
- **Men (Claude):** kod o'zgarishlari, `publish.sh` bilan paket yig'ish va zip tayyorlash, server tomonidagi xatolarni tuzatish. Sinovda nimadir ishlamasa — skrinshot yoki xato matnini yuboring.
