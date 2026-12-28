# ClubPass glavniy kompyuteri (Windows)

Klubda bitta **glavniy** — admin o'tiradigan Windows 10/11 (x64) kompyuter. Unda klub serveri va panel ishlaydi,
qolgan kompyuterlar unga lokal tarmoqda IP orqali ulanadi. Internet kerak emas; bo'lsa — hisobotlar bulutga ham boradi.

## O'rnatish

1. Glavniyni routerga kabel bilan ulang va routerda unga doimiy IP bering.
2. `ClubPass-Glavniy-….zip` ni oching (Extract All), ichidagi **ORNATISH.cmd** ni ikki marta bosing va ruxsat bering.
3. Oxirida chiqqan **Glavniy IP** ni yozib oling. Ish stolida «ClubPass panel» yorlig'i paydo bo'ladi.
4. `https://localhost/register` da klubni oching (7 kun sinov), keyin Sozlamalar → Litsenziya'dagi server kodini yuboring.
   Klub bulutda bor bo'lsa — yangisini ochmang, «Bulutdagi klubni ulash»ni bosing (pastda).
5. O'yin kompyuterlarida `Oyin-kompyuterlariga\ClubPass-ulash.exe` ni ishga tushiring (USB bilan yoki
   `http://<glavniy IP>:4000/app/agent/connector` dan). U glavniyni tarmoqdan topib, klub nomi va IP'sini ko'rsatadi:
   IP to'g'ri bo'lsa Enter, topilmasa IP'ni qo'lda yozing. Keyin ekranda chiqqan kodni panelda kiriting:
   «Kompyuter qo'shish» → «Kod bilan ulash». Bu faylni glavniyning o'zida ishlatmang.
   Ko'p kompyuterga: paneldan yuklangan ulash faylida manzil va token bor, kod so'ralmaydi; glavniy IP'si almashgan
   bo'lsa u ham tarmoqdan qidiradi.

Boshqa kompyuterdan panel: `https://<glavniy IP>`; brauzer ogohlantirmasligi uchun avval `http://<glavniy IP>/ca.crt`.

## Bulutdagi klubni ulash

1. Bulutda (https://admin.189-74-97-157.sslip.io) smenani yoping, ochiq sessiya va bronlar qolmasin.
2. Sozlamalar → «Glavniy kompyuter» → «Bog'lash kodini olish» (15 daqiqa amal qiladi).
3. Glavniyda `https://localhost/register` → «Bulutdagi klubni ulash» → kodni kiriting. Zonalar, tariflar, menyu, o'yinlar
   va xodimlar yuklab olinadi; login-parol bulutdagi bilan bir xil. Eski sessiya va smenalar bulutda qoladi.
4. O'yin kompyuterlarini glavniyga ulang (yuqoridagi 5-qadam), so'rovni tasdiqlashda mavjud raqamni tanlang.

Shundan keyin klub faqat glavniydan boshqariladi, bulut panelida ko'rish mumkin. Sessiya, buyurtma, smena, kassa va ombor
yozuvlari internet bo'lganda o'zi ketadi, bo'lmasa navbatda turadi (Sozlamalar → «Bulut bilan aloqa»). Routerda port ochish
kerak emas. Glavniyda o'zgartirilgan xodim paroli bulutga o'tmaydi. Glavniyning o'zida ochilgan klubni ulab bo'lmaydi.

Ulangan glavniyda internet bor paytda QR va hamyon ham ishlaydi. Mijoz QR'ni skanerlaganda hamyonidan 3 soatgacha o'yin puli
ushlab turiladi, qolgani o'yin tugagach qaytadi. O'yin paytida internet uzilsa mijoz ushlangan pul tugaguncha o'ynaydi, hisob
internet kelganda yoziladi. Internet yo'q paytda ekranda QR o'rniga kassir beradigan 6 xonali kod so'raladi. Kassada mijoz
hamyonini naqd to'ldirish uchun ham internet kerak.

Kompyuter almashsa: bulutdan yangi kod olib, yangi glavniyga kiriting — eskisi o'zi to'xtaydi (undagi yuborilmagan yozuvlar
bulutga bormaydi, shuning uchun avval navbat bo'shaganini tekshiring).

## Yangilash, zaxira, tiklash

- Yangilash: yangi to'plamdagi `ORNATISH.cmd` — avval zaxira oladi, ma'lumotlar saqlanadi.
- Zaxira har kecha 05:30 da (kompyuter o'chiq bo'lgan bo'lsa — yonganda): `C:\ProgramData\ClubPassServer\backups`, oxirgi 30 tasi.
  USB diskka nusxa: `server.json` ga `"backupCopyDir": "E:\\ClubPass"` qo'shing va `ClubPassServer` xizmatini qayta yoqing.
- Tiklash (administrator PowerShell): `.\restore.ps1 C:\ProgramData\ClubPassServer\backups\clubpass-….zip`
- O'chirish: `.\install.ps1 -Uninstall` (baza va zaxiralar qoladi).

## Tuzilishi

`ClubPassDb` xizmati — PostgreSQL (127.0.0.1:5441). `ClubPassServer` xizmati (`apps/agent/src/ClubPass.Server`) qolganini
yurgizadi va yiqilsa ko'taradi: Garnet (Redis o'rnida, 6381), API (4000), panel (3100), MediaMTX, Caddy (443/80).
Loglar: `C:\ProgramData\ClubPassServer\logs`. Bir nechta tarmoq kartasi bo'lsa — `server.json` ga `"serverIp": "192.168.1.10"`.

Yig'ish: `deploy/windows/build.sh`; Windows'siz sinov: `deploy/windows/test.sh` (xuddi shu tuzilma Linux konteynerida).
