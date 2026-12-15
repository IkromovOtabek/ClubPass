#!/bin/bash
# Ventoy'ni macOS'da USB'ga yozadi (rasmiy Ventoy2Disk.sh MBR rejimi bilan bir xil joylashuv,
# Secure Boot qo'llab-quvvatlash yoqilgan). DISKDAGI HAMMA MA'LUMOT O'CHADI.
# Ishlatish: sudo ./make-ventoy-usb.sh <ventoy-1.x.y papkasi> disk4
set -euo pipefail

VT_DIR=${1:?ventoy papkasi}
DISK_ID=${2:?disk nomi, masalan disk4}
LABEL=${LABEL:-RESCUE}
VENTOY_SECTOR_NUM=65536

[ "$(id -u)" = 0 ] || { echo "sudo bilan ishga tushiring"; exit 1; }
[ -f "$VT_DIR/boot/boot.img" ] && [ -f "$VT_DIR/boot/core.img.xz" ] && [ -f "$VT_DIR/ventoy/ventoy.disk.img.xz" ] \
  || { echo "Ventoy fayllari topilmadi: $VT_DIR"; exit 1; }
command -v xzcat >/dev/null || { echo "xz kerak: brew install xz"; exit 1; }

INFO=$(diskutil info "$DISK_ID")
echo "$INFO" | grep -qE 'Device Location: +External|Protocol: +USB' || { echo "$DISK_ID tashqi USB emas — to'xtatildi"; exit 1; }
echo "$INFO" | grep -qE 'Whole: +Yes' || { echo "$DISK_ID butun disk emas"; exit 1; }
BLOCK=$(echo "$INFO" | awk -F: '/Device Block Size/ {gsub(/[^0-9]/,"",$2); print $2}')
[ "$BLOCK" = 512 ] || { echo "Faqat 512 baytli sektor qo'llanadi (bor: $BLOCK)"; exit 1; }
SECTORS=$(echo "$INFO" | sed -nE 's/.*exactly ([0-9]+) 512-Byte-Units.*/\1/p')
SIZE_H=$(echo "$INFO" | awk -F: '/Disk Size/ {print $2}' | sed 's/(.*//;s/^ *//')
NAME=$(echo "$INFO" | awk -F: '/Media Name/ {print $2}' | sed 's/^ *//')

PART1_START=2048
PART1_END=$((SECTORS - VENTOY_SECTOR_NUM - 1))
PART2_START=$((PART1_END + 1))
MOD=$((PART2_START % 8))
PART1_END=$((PART1_END - MOD)); PART2_START=$((PART1_END + 1))
PART1_SIZE=$((PART1_END - PART1_START + 1))

echo "Disk: /dev/$DISK_ID — $NAME, $SIZE_H"
echo "Bo'lim 1 (exFAT '$LABEL'): $PART1_START..$PART1_END; bo'lim 2 (VTOYEFI): $PART2_START +$VENTOY_SECTOR_NUM"
if [ "${YES:-}" != 1 ]; then
  read -r -p "Diskdagi HAMMA ma'lumot o'chadi. Davom etish uchun '$DISK_ID' deb yozing: " ans
  [ "$ans" = "$DISK_ID" ] || { echo "Bekor qilindi"; exit 1; }
fi

RAW=/dev/r$DISK_ID
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

diskutil unmountDisk force "$DISK_ID"
dd if=/dev/zero of="$RAW" bs=1m count=1 2>/dev/null
dd if=/dev/zero of="$RAW" bs=512 count=$VENTOY_SECTOR_NUM seek=$PART2_START 2>/dev/null

# MBR: boot.img (446 bayt) + Ventoy disk UUID (384) + disk imzosi (440) + 2 ta bo'lim + 55AA
python3 - "$VT_DIR/boot/boot.img" "$TMP/mbr.bin" $PART1_START $PART1_SIZE $PART2_START $VENTOY_SECTOR_NUM <<'PY'
import os, struct, sys
boot, out, p1s, p1n, p2s, p2n = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:])
mbr = bytearray(512)
mbr[0:446] = open(boot, 'rb').read(446)
u = os.urandom(16)
mbr[384:400] = u
mbr[440:444] = os.urandom(4)
def entry(active, ptype, start, count):
    return struct.pack('<B3sB3sII', 0x80 if active else 0, b'\xfe\xff\xff', ptype, b'\xfe\xff\xff', start, count)
mbr[446:462] = entry(True, 0x07, p1s, p1n)
mbr[462:478] = entry(False, 0xEF, p2s, p2n)
mbr[510:512] = b'\x55\xaa'
open(out, 'wb').write(mbr)
PY

xzcat "$VT_DIR/boot/core.img.xz" | head -c $((2047 * 512)) > "$TMP/core.bin"
xzcat "$VT_DIR/ventoy/ventoy.disk.img.xz" | head -c $((VENTOY_SECTOR_NUM * 512)) > "$TMP/efi.bin"
[ "$(stat -f%z "$TMP/efi.bin")" = $((VENTOY_SECTOR_NUM * 512)) ] || { echo "ventoy.disk.img hajmi noto'g'ri"; exit 1; }

echo "Ventoy EFI bo'limi yozilmoqda..."
dd if="$TMP/efi.bin" of="$RAW" bs=512 seek=$PART2_START conv=sync 2>/dev/null
echo "GRUB core yozilmoqda..."
dd if="$TMP/core.bin" of="$RAW" bs=512 seek=1 conv=sync 2>/dev/null
echo "MBR yozilmoqda..."
dd if="$TMP/mbr.bin" of="$RAW" bs=512 count=1 2>/dev/null
sync

# macOS bo'limlar jadvalini qayta o'qisin
diskutil unmountDisk force "$DISK_ID" >/dev/null 2>&1 || true
sleep 2
diskutil list "$DISK_ID"
[ -e "/dev/r${DISK_ID}s1" ] || { echo "/dev/${DISK_ID}s1 ko'rinmadi — USB'ni chiqarib qayta ulang va newfs_exfat'ni qo'lda bajaring"; exit 1; }
diskutil unmount force "${DISK_ID}s1" >/dev/null 2>&1 || true

echo "1-bo'lim exFAT formatlanmoqda..."
newfs_exfat -v "$LABEL" -b 131072 "/dev/r${DISK_ID}s1"
sync
diskutil mountDisk "$DISK_ID" || true
echo "Tayyor: Ventoy $(cat "$VT_DIR/ventoy/version") /dev/$DISK_ID ga o'rnatildi."
