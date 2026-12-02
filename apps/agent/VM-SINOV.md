# Windows agentini virtual mashinada sinash (Mac, Apple Silicon)

Maqsad — Bosqich 4 tayyorlik mezonini Windows 11'da tekshirish. Virtual mashina (VM) — Mac ichida
ishlaydigan alohida "kompyuter"; klub PC'si o'rnida shu bo'ladi.

Kim nima qiladi: **siz** — VM va Windows'ni o'rnatasiz, agentni o'rnatib sinaysiz; **Claude** — server
tomonini ishga tushiradi, kerak bo'lsa sessiya ochadi, loglarni ko'radi va xatolarni tuzatadi.

## 1. VM tayyorlash (bir marta, ~40 daqiqa)

1. **UTM** (bepul) o'rnating: https://mac.getutm.app
2. **Windows 11 ARM64** ISO'sini Microsoft saytidan yuklab oling:
   https://www.microsoft.com/software-download/windows11arm64
3. UTM → Create a New Virtual Machine → **Virtualize** → Windows → ISO'ni tanlang.
   - CPU 4, RAM 8 GB, disk 64 GB; "Install drivers and SPICE tools" belgisi qolsin.
   - Network: **Shared Network** (standart).
4. Windows o'rnatilganda birinchi akkaunt — **administrator** (masalan `admin`). Internet so'rasa,
   `Shift+F10` → `oobe\bypassnro` bilan lokal akkaunt yaratish mumkin.
5. Mijoz akkaunti: Settings → Accounts → Other users → Add account → "I don't have this person's sign-in
   information" → "Add a user without a Microsoft account" → nom `mijoz`, **Standard user** (admin emas).

## 2. Agentni VM'ga ko'chirish

Mac'da (terminal) papkani vaqtincha ulashing:

```bash
python3 -m http.server 8090 -d ~/Desktop
```

VM'da (admin akkaunt) brauzerda oching va yuklab oling:
`http://192.168.1.10:8090/ClubPassAgent-win-arm64.zip` → arxivni chiqaring (Extract All).
Shu yerning o'zida tekshiring: `http://192.168.1.10:4000/health` → `{"status":"ok"...}` chiqishi kerak.

> `192.168.1.10` — Mac'ning hozirgi IP manzili. Wi-Fi almashsa o'zgaradi: `ipconfig getifaddr en0`.

## 3. O'rnatish

1. Mac'da admin panel → **Sozlamalar → Kompyuterlar → PC #2 → Ulanish kodi** (10 daqiqa amal qiladi).
2. VM'da Start → "PowerShell" → o'ng tugma → **Run as administrator**:

```powershell
cd $HOME\Downloads\ClubPassAgent-win-arm64\win-arm64
Get-ChildItem | Unblock-File
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server http://192.168.1.10:4000 -Code <KOD>
```

"ClubPass o'rnatildi va ishga tushdi" chiqsa — tayyor. Admin panel → Zal'da PC #2 "Bo'sh" bo'ladi.

3. Admin akkauntdan chiqing (Sign out) va **mijoz** bilan kiring → qulf ekrani (PC raqami va QR).
   Birinchi kirishda ish stoli bir marta ko'rinishi mumkin; mijoz bilan qayta kirgach o'rnida ClubPass bo'ladi.

## 4. Tekshiruv ro'yxati

Har bir bandni sinab, natijani (ishladi / ishlamadi + skrinshot) yozing.

**Qulf ekrani**

- [ ] Alt+Tab, Win, Ctrl+Esc, Alt+F4, Alt+Esc ishlamaydi
- [ ] Ctrl+Alt+Del: Task Manager va "Lock" yo'q
- [ ] Admin akkauntdan `taskkill /F /IM ClubPass.Shell.exe` → mijoz ekranida ~1 s'da qayta chiqadi
      (ikkala akkaunt bir vaqtda: mijozdan "Switch user" orqali)

**Naqd sessiya (admin ochadi)** — admin panel → Kassa → smenani oching → Zal → PC #2 → "Naqd ochish"

- [ ] Ekran ochiladi: o'yinlar ro'yxati (launcher) va o'ng panel ("To'lanadi (naqd)", vaqt)
- [ ] "Bloknot (sinov)" ochiladi; katalogda yo'q dastur ochilmaydi
- [ ] Paneldan buyurtma (naqd) → admin panel → Buyurtmalar'da ovozli xabar; qabul/yetkazildi panelda ko'rinadi
- [ ] Panel "Chiqish" → qulf; ochiq Bloknot yopiladi; Kassa'da naqd sessiya summasi qo'shiladi

**Hamyon sessiyasi (QR)** — telefonda Telegram bot hali ulanmagan bo'lsa, Claude'ga "QR sessiya och" deng:
u QR tokenini serverdan olib Mini App'ni brauzerda ochadi.

- [ ] Ochilgach panelda "Hisobingizda" balans; buyurtma "Hisobdan" ishlaydi
- [ ] Balans tugaganda yoki Mini App'dan tugatilganda qulflanadi

**Ishonchlilik**

- [ ] UTM'da tarmoqni uzing (VM sozlamalari → Network → o'chirish yoki Windows'da Wi-Fi/Ethernet'ni o'chirish)
      → sessiya to'langan vaqtgacha ishlaydi, keyin qulflanadi; tarmoq qaytsa qayta ulanadi
- [ ] Admin akkauntda Windows soatini oldinga/orqaga surish vaqt hisobini o'zgartirmaydi
- [ ] Admin panel: Qulflash / Sessiyasiz ochish / Texnik rejim / Qayta yuklash ishlaydi
- [ ] Qulf ekranida **Ctrl+Shift+F12** → PIN (dev bazada `4821`) → texnik rejim; noto'g'ri PIN 5 marta → 5 daqiqa blok;
      "Chiqish" → qulf
- [ ] VM qayta yuklangach agent o'zi ishga tushadi va qulf ekrani chiqadi

## 5. Muammo bo'lsa

- Loglar: Event Viewer → Windows Logs → Application, manba **ClubPass** — xatoni skrinshot qiling.
- Xizmat holati (admin PowerShell): `Get-Service ClubPass`
- Qayta o'rnatish: avval `.\install.ps1 -Uninstall`, keyin yangi ulanish kodi bilan o'rnating.
- Mac IP o'zgargan bo'lsa — qayta o'rnating (server manzili ro'yxatdan o'tishda saqlanadi).
