#!/bin/bash
# Portable dasturlarni rasmiy manbalardan yuklab, USB uchun Tools/ papkasini tayyorlaydi.
# Ishlatish: ./fetch-tools.sh <chiqish papkasi>
set -uo pipefail
OUT=${1:?chiqish papkasi}
mkdir -p "$OUT" && cd "$OUT" || exit 1

get() { # get <papka> <fayl> <url>
  mkdir -p "$1"
  if [ -s "$1/$2" ]; then echo "bor: $1/$2"; return; fi
  echo "yuklanmoqda: $1/$2"
  curl -fL --retry 3 --connect-timeout 20 -o "$1/$2.part" "$3" && mv "$1/$2.part" "$1/$2" || { rm -f "$1/$2.part"; echo "XATO: $3"; }
}
unz() { # unz <zip> <papka>
  [ -s "$1" ] && unzip -oq "$1" -d "$2" && rm -f "$1"
}

get Sysinternals SysinternalsSuite.zip https://download.sysinternals.com/files/SysinternalsSuite.zip && unz Sysinternals/SysinternalsSuite.zip Sysinternals
get CrystalDiskInfo cdi.zip https://sourceforge.net/projects/crystaldiskinfo/files/latest/download && unz CrystalDiskInfo/cdi.zip CrystalDiskInfo
get HWiNFO hwinfo.zip https://sourceforge.net/projects/hwinfo/files/latest/download && unz HWiNFO/hwinfo.zip HWiNFO
get BlueScreenView bsv.zip https://www.nirsoft.net/utils/bluescreenview-x64.zip && unz BlueScreenView/bsv.zip BlueScreenView
get 7-Zip 7z-x64.exe https://www.7-zip.org/a/7z2409-x64.exe
get AdwCleaner adwcleaner.exe https://downloads.malwarebytes.com/file/adwcleaner
get KVRT KVRT.exe https://devbuilds.s.kaspersky-labs.com/devbuilds/KVRT/latest/full/KVRT.exe
get Runtimes VisualCppRedist_AIO_x86_x64.exe https://github.com/abbodi1406/vcredist/releases/latest/download/VisualCppRedist_AIO_x86_x64.exe
get Runtimes directx_Jun2010_redist.exe https://download.microsoft.com/download/8/4/A/84A35BF1-DAFE-4AE8-82AF-AD2AE20B6B14/directx_Jun2010_redist.exe
get Browsers GoogleChromeStandaloneEnterprise64.msi https://dl.google.com/chrome/install/GoogleChromeStandaloneEnterprise64.msi
mkdir -p ClubPass SDIO Drivers
echo "Tayyor: $OUT"; du -sh "$OUT"/* 2>/dev/null
