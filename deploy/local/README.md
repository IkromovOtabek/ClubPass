# Internetsiz klub serveri

ClubPass butunlay klub ichidagi bitta kompyuterda (mini-PC, Ubuntu) ishlaydi. Kompyuterlar unga kabel va
switch orqali ulanadi; internet va WiFi kerak emas.

## 1. Ofisda (internet bor joyda)

1. Mini-PC: Ubuntu Server 24.04, 8 GB RAM, SSD. Docker Engine va compose plagini o'rnatiladi.
2. To'plamni yig'ish: `deploy/local/build.sh amd64` → `deploy/local/out/clubpass-local-….tar`.
   Undan oldin agent: `apps/agent/installer/publish.sh x64`.
3. Super admin panelda klub qo'shiladi, ish rejimi — **Oflayn**.

## 2. Klubda

1. Serverga doimiy IP beriladi (masalan `192.168.1.10`), sana va vaqt tekshiriladi.
2. `tar xf clubpass-local-….tar && cd clubpass-local-… && sudo ./install.sh 192.168.1.10`
3. Admin kompyuterida `http://192.168.1.10/ca.crt` yuklab olinib, «Trusted Root Certification Authorities»ga
   o'rnatiladi (aks holda brauzer ogohlantiradi).
4. `https://192.168.1.10/register` — klub va egasi yaratiladi (faqat bir marta mumkin, 7 kun sinov).
5. Sozlamalar → **Litsenziya**: server kodi super adminga yuboriladi, olingan kalit shu yerga kiritiladi.
6. «Kompyuter qo'shish» orqali kompyuterlar ulanadi.

Mijoz kassirdan 6 raqamli kod oladi va qulf ekranida kiritadi, yoki kassir kompyuterni paneldan ochadi.

## Xizmat

- Zaxira: har kecha 05:30, `/opt/clubpass/backups` (30 ta). Boshqa diskka ham: `.env`da `BACKUP_COPY_DIR=/mnt/usb`.
- Qo'lda zaxira: `sudo /opt/clubpass/backup.sh`; tiklash: `sudo /opt/clubpass/restore.sh <fayl>`.
- Yangilash: yangi to'plam papkasida `sudo ./update.sh` (avval zaxira oladi).
- Soat: internet yo'q, shuning uchun vaqtni BIOS batareyasi saqlaydi. Soat 1 kundan ko'p orqaga ketsa klub
  bloklanadi — sanani to'g'rilash kifoya.

## Ishlamaydi

Telegram bot, Mini App va mobil ilova, QR, mijoz hamyoni va onlayn to'lov, o'yin muqovalarini avtomatik topish,
UzbekVoice, aqlli rozetkalar. Bu bo'limlar panelda yashiriladi.
