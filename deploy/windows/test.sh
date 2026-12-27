#!/usr/bin/env bash
# Glavniy to'plamini Windows'siz sinash: `build.sh linux` natijasi alohida konteynerda (portlar tashqariga ochilmaydi).
#   deploy/windows/test.sh [to'plam papkasi]
# Tekshiradi: ishga tushish, HTTPS panel, ro'yxatdan o'tish, yiqilgan jarayon tiklanishi, Garnet xotirasi, zaxira/tiklash.
# Tekshirmaydi: install.ps1, Windows xizmatlari, firewall — ular haqiqiy Windows'da sinaladi.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$(ls -dt "$HERE"/out/ClubPass-Glavniy-*/Glavniy/ | head -1)}"
C="clubpass-glavniy-test-$$"
trap 'docker rm -fv "$C" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$C" --platform linux/arm64 -v "$(cd "$OUT" && pwd)/server:/cp-ro:ro" --entrypoint sleep postgres:16 infinity >/dev/null
sh_() { docker exec -e CLUBPASS_SERVER_HOME=/cp -e CLUBPASS_SERVER_DATA=/data "$C" timeout 150 bash -euo pipefail -c "$1"; }
say() { echo "✓ $1"; }

sh_ 'apt-get -qq update >/dev/null && apt-get -qq install -y curl libicu-dev openssl procps >/dev/null 2>&1; cp -r /cp-ro /cp; mkdir -p /cp/pgsql; ln -s "$(dirname "$(readlink -f /usr/lib/postgresql/16/bin/pg_dump)")" /cp/pgsql/bin
/cp/ClubPass.Server init > /tmp/pw; chmod 644 /tmp/pw; mkdir -p /pg; chown postgres /pg
su postgres -c "/usr/lib/postgresql/16/bin/initdb -D /pg -U clubpass -E UTF8 --locale=C -A scram-sha-256 --pwfile=/tmp/pw >/dev/null && /usr/lib/postgresql/16/bin/pg_ctl -D /pg -o \"-p 5441 -c listen_addresses=127.0.0.1\" -l /tmp/pg.log -w start >/dev/null"
PGPASSWORD=$(cat /tmp/pw) createdb -h 127.0.0.1 -p 5441 -U clubpass clubpass'
say "baza yaratildi"
docker exec -d -e CLUBPASS_SERVER_HOME=/cp -e CLUBPASS_SERVER_DATA=/data "$C" bash -c '/cp/ClubPass.Server > /tmp/server.log 2>&1'
wait_up() { sh_ 'for i in $(seq 90); do curl -sfk https://localhost/api/health >/dev/null && exit 0; sleep 1; done; cat /tmp/server.log; tail -n 20 /data/logs/*.log; exit 1'; }
wait_up; say "server va HTTPS panel ishga tushdi"

sh_ '[ "$(curl -sk -o /dev/null -w "%{http_code}" https://localhost/login)" = 200 ]
curl -sk https://localhost/api/local/status | grep -q "\"offline\":true"
IP=$(/cp/ClubPass.Server ip); curl -sf http://$IP/ca.crt | openssl x509 -noout -subject >/dev/null
curl -sf --cacert <(curl -s http://$IP/ca.crt) https://$IP/api/health >/dev/null
curl -sf http://$IP:4000/app/agent | grep -q "\"available\":true"'
say "panel, sertifikat, IP va agent fayli"
sh_ 'curl -sfk https://localhost/api/auth/register-club -H "content-type: application/json" -d "{\"clubName\":\"Sinov\",\"firstName\":\"Ega\",\"phone\":\"+998901234567\",\"login\":\"ega_sinov\",\"password\":\"Sinov-12345\"}" > /tmp/reg.json || { curl -sk https://localhost/api/auth/register-club -H "content-type: application/json" -d "{}"; exit 1; }'
say "klub ochildi"

# O'yin kompyuteri: ulash dasturi (net48) mono'da, boshqa konteynerdan glavniyni o'zi topadi. PowerShell o'rnida — soxta
IP="$(sh_ '/cp/ClubPass.Server ip' | tail -1)"
ulash() { printf "$1" | docker run --rm -i -v "$(cd "$OUT" && pwd)/server/agent/ClubPass-ulash.exe:/pc/ClubPass-ulash.exe:ro" mono:6.12 bash -c '
  printf "#!/bin/sh\necho PS: \"\$@\"\n" > /usr/local/bin/powershell.exe; chmod +x /usr/local/bin/powershell.exe; timeout 100 mono /pc/ClubPass-ulash.exe' 2>&1; }
R="$(ulash '\n')"; echo "$R" | grep -v '%' | sed 's/^/    /'
echo "$R" | grep -q "1) Sinov — $IP (" && echo "$R" | grep -q "PS: .*-Server 'http://$IP:4000'" && ! echo "$R" | grep -q EnrollToken || exit 1
R="$(ulash "0\\n8.8.8.8\\n$IP\\n")"
echo "$R" | grep -q "Tushunarsiz" && echo "$R" | grep -q "Topildi: Sinov — $IP" && echo "$R" | grep -q "PS: .*-Server 'http://$IP:4000'" || { echo "$R"; exit 1; }
say "ulash dasturi glavniyni tarmoqdan topdi, IP qo'lda ham ishladi"

cache() { sh_ "cd /cp/api && timeout 10 /cp/node/node -e \"const R=require('ioredis');const r=new R(6381,'127.0.0.1',{maxRetriesPerRequest:3});r.$1.then(v=>{console.log(v);process.exit()},()=>process.exit(1))\""; }
[ "$(cache "set('sinov:k','qiymat')")" = OK ]
sleep 3 # AOF har soniyada yoziladi
sh_ 'pkill -9 -f "[d]ist/main.js"; pkill -9 GarnetServer; sleep 3'
wait_up
for i in $(seq 10); do V="$(cache "get('sinov:k')" || true)"; [ "$V" = qiymat ] && break; sleep 1; done
[ "$V" = qiymat ] || { echo "Garnet xotirasi tiklanmadi: $V"; exit 1; }
say "yiqilgan server va Garnet o'zi tiklandi, ma'lumot saqlandi"

sh_ 'F=$(/cp/ClubPass.Server backup | tail -1); test -s "$F"
Q() { PGPASSWORD=$(cat /tmp/pw) psql -h 127.0.0.1 -p 5441 -U clubpass clubpass -Atc "$1"; }
Q "update \"Club\" set name='"'"'Buzilgan'"'"'"
pkill -TERM -f "^/cp/ClubPass.Server$"; for i in $(seq 30); do pgrep -f "[d]ist/main.js|[G]arnetServer|[c]addy run" >/dev/null || break; sleep 1; done
! pgrep -fa "[d]ist/main.js|[G]arnetServer|[c]addy run"
/cp/ClubPass.Server restore "$F" >/dev/null; [ "$(Q "select name from \"Club\"")" = Sinov ]'
say "toza to'xtash, zaxira va tiklash"
docker exec -d -e CLUBPASS_SERVER_HOME=/cp -e CLUBPASS_SERVER_DATA=/data "$C" bash -c '/cp/ClubPass.Server > /tmp/server2.log 2>&1'
wait_up
sh_ 'curl -sfk https://localhost/api/auth/admin/login -H "content-type: application/json" -d "{\"login\":\"ega_sinov\",\"password\":\"Sinov-12345\"}" | grep -q accessToken; grep -c "Billing taymeri" /data/logs/api.log >/dev/null; ! grep -h " ERROR " /data/logs/api.log'
say "qayta ishga tushish va kirish"
echo "Hammasi joyida"
