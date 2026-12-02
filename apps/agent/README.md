# ClubPass Agent (.NET 8, Windows)

Klub kompyuterini qulflaydi, QR ko'rsatadi, server buyrug'i bilan ochadi/yopadi. Hisob-kitob faqat serverda.

## Tuzilma

| Loyiha                      | Platforma                     | Vazifasi                                                                                                          |
| --------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `src/ClubPass.Core`         | net8.0 (har qanday OS)        | Socket.IO aloqa, holat mashinasi (`AgentCore`), `paidUntil` imzosi, PIN, IPC, sozlama                             |
| `src/ClubPass.Service`      | Windows xizmati (SYSTEM)      | Server bilan aloqa, Shell watchdog'i, named pipe, Task Manager siyosati, o'yinlarni yopish, reboot                |
| `src/ClubPass.Shell`        | WPF (foydalanuvchi sessiyasi) | Neon dizayn: qulf ekrani (QR / ilovani yuklab olish QR'i), o'yinlar (guruhlar), o'ng panel, ogohlantirishlar, klaviatura hook'i, PIN |
| `tests/ClubPass.Core.Tests` | xUnit                         | Yadro testlari (imzo/PIN vektorlari Node server kodidan)                                                          |
| `tools/ClubPass.DevAgent`   | net8.0 konsol                 | Yadroni Windows'siz, haqiqiy server bilan sinash                                                                  |
| `installer/`                |                               | `ClubPass.iss` (Inno Setup), `build.ps1`, `publish.sh`, `install.ps1`                                             |

WS hodisa nomlari `packages/shared/src/ws-events.ts` bilan bir xil — `ProtocolParityTests` tekshiradi.

## Xavfsizlik modeli

- Ekran faqat server imzolagan `paidUntil`gacha ochiq. Vaqt — server vaqti + monoton soat (Windows soatini
  o'zgartirish yordam bermaydi).
- Aloqa uzilsa sessiya `paidUntil`gacha davom etadi, keyin qulf. Server ham 30 s'dan keyin `AGENT_OFFLINE` bilan yopadi.
- Shell — faqat ko'rinish. Qarorlar SYSTEM xizmatida. Xizmat bilan aloqa bo'lmasa ekran qulf (fail-closed).
  Shell pipe serveri haqiqiy xizmat ekanini tekshiradi (session 0, `ClubPass.Service`).
- Shell yopilsa/o'ldirilsa xizmat uni ~1 s ichida qayta ochadi. Xizmatni oddiy foydalanuvchi to'xtata olmaydi.
- Qulf holatida Win, Alt+Tab, Alt+Esc, Ctrl+Esc, Alt+F4, Ctrl+Shift+Esc bloklanadi. Ctrl+Alt+Del'ni Windows
  dasturga bloklatmaydi — uning o'rniga Task Manager, "Lock", "Change password" siyosat bilan o'chiriladi.
- Agent kaliti `C:\ProgramData\ClubPass\agent.json`da DPAPI (LocalMachine) bilan shifrlangan; papka — faqat SYSTEM va adminlar.
- Texnik rejim: qulf ekranida **Ctrl+Shift+F12** → klub PIN'i (admin panel/`PATCH /clubs/:id {agentPin}`).
  PIN hash'i (PBKDF2) agentga keladi — offline ham ishlaydi; 5 xato → 5 daqiqa blok.
- **O'yin ish stoli:** mijoz (oddiy) akkauntida xizmat `HKU\<sid>\...\Winlogon\Shell`ni ClubPass Shell'ga qo'yadi —
  keyingi kirishdan boshlab Windows ish stoli/taskbar o'rniga faqat katalogdagi o'yinlar (admin `POST /clubs/:id/games`).
  Administrator akkauntiga tegilmaydi. Texnik rejimda "Windows ish stoli (Explorer)" tugmasi bor.
- **Dizayn (Neon)** — `/pc-preview` bilan bir xil: chap tepada UZ | RU, soat/sana, internet tezligi va ping
  (`GET /health` + `GET /agent/speedtest`, 30 s); fon — admin tanlagan (`Club.pcBackground`, rasm `/assets/<id>`).
  Qulf ekranida "iOS va Android ilovasini yuklab olish" tugmasi QR'ni `/app/download`ga almashtiradi.
- **O'yinlar:** `Game.groupName` bo'yicha bo'limlar va filtr; sichqoncha ustiga kelganda "▶ Ochish".
- **O'ng panel** (ochiq rejimda doim ko'rinadi): sozlamalar qatori, joy/klub/zona, o'tgan va qolgan vaqt,
  summa (hamyon: balans · ishlatildi; naqd summa bilan: to'langan · ishlatildi · qolgan; chiqquncha: to'lanadi),
  "Buyurtma", "Buyurtmalarim", "Chiqish"; yig'ish tugmasi.
- **Sozlamalar** haqiqiy Windows sozlamalarini o'zgartiradi (`QuickSettings.cs`): ovoz/ovozsiz (Core Audio),
  mikrofon, sichqoncha tezligi, ikki marta bosish, tugmalarni almashtirish, yorqinlik (gamma), klaviatura tili
  (EN/RU/UZ). Registry'ga yozilmaydi; sessiya tugaganda dastlabki qiymatlar qaytariladi.
- **Ogohlantirish:** qolgan vaqt 30/20/10 daqiqadan o'tganda signal + ovoz (SAPI: ru — rus ovozi, uz — turkcha
  ovoz bo'lsa, bo'lmasa faqat signal) va ekran tepasida 8 soniyalik neon xabar (`TimeAlerts.cs`).
- Sessiya tugagach foydalanuvchi sessiyasidagi jarayonlar yopiladi (Windows qobig'i va `KeepProcesses` ro'yxatidan tashqari).

**Klub kompyuteri talablari:** mijoz Windows akkaunti **oddiy foydalanuvchi** (administrator emas), avtomatik kirish
(auto-logon) yoqilgan. Administrator akkaunti bilan xizmatni to'xtatish va siyosatlarni o'zgartirish mumkin.

Qadamma-qadam o'rnatish (Mac, Windows VM, klub kompyuteri): [QOLLANMA.md](QOLLANMA.md).

## Mac'da ishlash

```bash
export PATH="$HOME/.dotnet:$PATH"        # .NET 8 SDK (dotnet-install.sh bilan o'rnatilgan)
cd apps/agent
dotnet test tests/ClubPass.Core.Tests    # yadro testlari
dotnet build ClubPass.Agent.sln          # Windows loyihalari ham yig'iladi (ishga tushmaydi)

# Yadroni haqiqiy server bilan sinash (pnpm dev ishlab turgan bo'lsin)
dotnet run --project tools/ClubPass.DevAgent -- run --key dev-agent-pc-2
#   stdin: end | pin <PIN> | exit | q

installer/publish.sh arm64               # Windows ARM (UTM/Parallels) uchun → publish/win-arm64
installer/publish.sh x64                 # oddiy kompyuterlar uchun
```

## Ro'yxatdan o'tish (pairing)

1. Admin: `POST /clubs/:clubId/pcs/:pcId/pairing-code` → 8 belgili kod (10 daqiqa, bir martalik).
2. O'rnatish: `ClubPass.Service.exe pair --server <URL> --code <KOD>` (installer o'zi chaqiradi) →
   `POST /agent/pair` → yangi agent kaliti (eski kalit bekor, eski agent uziladi).

## Windows'da sinash (Bosqich 4 tayyorlik mezoni)

Windows 11 virtual mashina (Mac'da: UTM yoki Parallels, Windows 11 ARM). Bosqichma-bosqich qo'llanma: [VM-SINOV.md](VM-SINOV.md).

1. Mac'da: `installer/publish.sh arm64`, `publish/win-arm64` papkasini VM'ga ko'chiring.
2. VM'da oddiy (admin bo'lmagan) foydalanuvchi yarating — mijoz shu akkauntda o'tiradi.
3. Admin PowerShell: `.\install.ps1 -Server http://<Mac IP>:4000 -Code <KOD>`.
4. Oddiy foydalanuvchi bilan kiring → qulf ekrani va QR.

Tekshiruv ro'yxati:

- [ ] Qulf ekranida Alt+Tab, Win, Ctrl+Esc, Alt+F4, Alt+Esc ishlamaydi
- [ ] Ctrl+Alt+Del → Task Manager yo'q (yoki o'chirilgan), "Lock" yo'q
- [ ] Shell jarayonini o'ldirish (admin akkauntdan `taskkill /F /IM ClubPass.Shell.exe`) → ~1 s'da qayta chiqadi
- [ ] Sessiya boshlanadi → ekran ochiladi, burchakda qolgan vaqt/balans; "Chiqish" ishlaydi
- [ ] Panel sozlamalari: ovoz, mikrofon, sichqoncha, yorqinlik, klaviatura tili o'zgaradi; sessiya tugagach qaytadi
- [ ] Qolgan vaqt 30/20/10 daqiqada signal, ovoz va ekran xabari (dev: `dev:topup` bilan kichik summa)
- [ ] O'yinlar guruhlar bo'yicha, filtr ishlaydi, hover → "Ochish"; UZ | RU tili barcha oynalarda almashadi
- [ ] Internet uzilganda sessiya `paidUntil`gacha ishlaydi, keyin qulflanadi
- [ ] Windows soatini oldinga/orqaga surish vaqtni o'zgartirmaydi
- [ ] Admin buyruqlari: lock / unlock / reboot / texnik xizmat
- [ ] Ctrl+Shift+F12 + PIN → texnik rejim, "Chiqish" → qulf
- [ ] Sessiya tugagach ochiq o'yin/brauzer yopiladi
- [ ] Mijoz akkauntida qayta kirgach Windows ish stoli o'rniga ClubPass launcher; faqat katalogdagi o'yinlar ochiladi
- [ ] Admin naqd sessiya ochadi (`POST .../pcs/:pcId/cash-session`) → panelda "To'lanadi (naqd)"; "Chiqish" → summa smenaga
- [ ] Paneldan buyurtma (hisobdan va naqd) → admin `GET /clubs/:id/orders`da ko'radi; holat panelda yangilanadi

Loglar: Event Viewer → Windows Logs → Application, manba `ClubPass`.

## Installer

Windows'da (Inno Setup 6 o'rnatilgan): `powershell -File installer\build.ps1 -Arch x64` →
`installer\Output\ClubPassAgentSetup-x64.exe`. Jim o'rnatish: `/VERYSILENT /SERVER=<URL> /CODE=<KOD>`.
