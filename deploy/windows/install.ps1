<#
  ClubPass GLAVNIY kompyuteri: klub serverini o'rnatish yoki yangilash (Windows 10/11 x64).
  «O'rnatish.cmd» shu faylni administrator sifatida ishga tushiradi. Internet kerak emas.

  Nima qiladi:
    1. Yangilash bo'lsa — avval zaxira oladi va eski xizmatni to'xtatadi.
    2. Fayllarni C:\Program Files\ClubPassServer ga ko'chiradi.
    3. PostgreSQL bazasini yaratadi (birinchi marta) — "ClubPassDb" xizmati, faqat shu kompyuterdan ochiq.
    4. "ClubPassServer" xizmati: server, panel, HTTPS, kameralar. Kompyuter yonganda o'zi ishga tushadi.
    5. Firewall (faqat lokal tarmoq), uyqu rejimini o'chirish, panel sertifikati va ish stoliga yorliq.
  O'chirish: install.ps1 -Uninstall (baza va zaxiralar C:\ProgramData\ClubPassServer da qoladi)
#>
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$Src = $PSScriptRoot
$Dir = Join-Path $env:ProgramFiles 'ClubPassServer'
$Data = Join-Path $env:ProgramData 'ClubPassServer'
$Exe = Join-Path $Dir 'ClubPass.Server.exe'
$Pg = Join-Path $Dir 'pgsql\bin'
$PgData = Join-Path $Data 'pgdata'
$Port = 5441

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Administrator sifatida ishga tushiring' }
if (-not [Environment]::Is64BitOperatingSystem) { throw '64-bitli Windows kerak' }

function Invoke-Checked([string]$File, [string[]]$Arguments) {
  # Dasturlar stderr'ga oddiy xabar ham yozadi — faqat chiqish kodi tekshiriladi
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $File @Arguments 2>&1 | ForEach-Object { "$_" } | Out-Host } finally { $ErrorActionPreference = $old }
  if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $File -Leaf) xatosi (kod $LASTEXITCODE)" }
}
function Stop-ServiceIfExists([string]$Name) {
  $s = Get-Service $Name -ErrorAction SilentlyContinue
  if ($s -and $s.Status -ne 'Stopped') { Stop-Service $Name -Force; $s.WaitForStatus('Stopped', '00:01:00') }
}

if ($Uninstall) {
  foreach ($n in 'ClubPassServer', 'ClubPassDb') {
    Stop-ServiceIfExists $n
    if (Get-Service $n -ErrorAction SilentlyContinue) { sc.exe delete $n | Out-Null }
  }
  Get-NetFirewallRule -Group 'ClubPassServer' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Start-Sleep -Seconds 2
  Remove-Item $Dir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "O'chirildi. Baza va zaxiralar qoldi: $Data"
  return
}

$installed = Test-Path (Join-Path $PgData 'PG_VERSION')
if (-not $installed) {
  # Boshqa dastur egallagan port tushunarsiz xato bermasin
  foreach ($p in 80, 443, 3100, 4000, $Port, 6381, 8554, 8889) {
    $busy = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($busy) {
      $name = (Get-Process -Id $busy.OwningProcess -ErrorAction SilentlyContinue).ProcessName
      throw "$p-port band ($name). Shu dasturni yoping yoki o'chiring, keyin qayta urinib ko'ring"
    }
  }
}
elseif (Test-Path $Exe) {
  Write-Host 'Yangilashdan oldin zaxira olinmoqda...'
  Start-Service ClubPassDb -ErrorAction SilentlyContinue
  Invoke-Checked $Exe @('backup')
}

Stop-ServiceIfExists 'ClubPassServer'
Stop-ServiceIfExists 'ClubPassDb'

Write-Host "Fayllar ko'chirilmoqda (1-3 daqiqa)..."
New-Item -ItemType Directory -Force $Dir, $Data | Out-Null
robocopy (Join-Path $Src 'server') $Dir /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Fayllar ko'chirilmadi (robocopy $LASTEXITCODE)" }

# Sirlar, baza va zaxiralar: faqat SYSTEM va administratorlar (SID — Windows tiliga bog'liq emas)
Invoke-Checked 'icacls.exe' @($Data, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '/Q')
$dbPassword = (& $Exe init | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or -not $dbPassword) { throw 'Server sirlari yaratilmadi' }

# PostgreSQL uchun Visual C++ kutubxonasi (toza Windows'da bo'lmasligi mumkin)
$vc = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -ErrorAction SilentlyContinue
if (-not $vc -or $vc.Installed -ne 1) {
  $p = Start-Process (Join-Path $Src 'vc_redist.x64.exe') '/install /quiet /norestart' -Wait -PassThru
  if ($p.ExitCode -notin 0, 1638, 3010) { throw "Visual C++ kutubxonasi o'rnatilmadi (kod $($p.ExitCode))" }
}

if (-not $installed) {
  Write-Host 'Baza yaratilmoqda...'
  if (Test-Path $PgData) { Remove-Item $PgData -Recurse -Force } # avvalgi urinish yarmida qolgan (PG_VERSION yo'q)
  New-Item -ItemType Directory -Force $PgData | Out-Null
  # initdb administrator huquqini tashlab ishlaydi — papkaga joriy foydalanuvchi va NETWORK SERVICE kerak
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  Invoke-Checked 'icacls.exe' @($Data, '/grant', '*S-1-5-20:(RX)', "*${me}:(RX)", '/Q')
  Invoke-Checked 'icacls.exe' @($PgData, '/grant', '*S-1-5-20:(OI)(CI)F', "*${me}:(OI)(CI)F", '/Q')
  $pw = Join-Path $PgData '..\pw.tmp'
  [IO.File]::WriteAllText($pw, $dbPassword)
  Invoke-Checked 'icacls.exe' @($pw, '/grant', "*${me}:R", '/Q')
  try {
    Invoke-Checked (Join-Path $Pg 'initdb.exe') @('-D', $PgData, '-U', 'clubpass', '-E', 'UTF8', '--locale=C', '-A', 'scram-sha-256', "--pwfile=$pw")
  } finally { Remove-Item $pw -Force }
  Add-Content (Join-Path $PgData 'postgresql.conf') "`nlisten_addresses = '127.0.0.1'`nport = $Port`nlogging_collector = on`nlog_filename = 'pg-%a.log'`nlog_truncate_on_rotation = on`nlog_rotation_age = 1d"
}
if (-not (Get-Service ClubPassDb -ErrorAction SilentlyContinue)) {
  Invoke-Checked (Join-Path $Pg 'pg_ctl.exe') @('register', '-N', 'ClubPassDb', '-D', $PgData, '-S', 'auto', '-U', 'NT AUTHORITY\NetworkService')
}
sc.exe failure ClubPassDb reset= 0 actions= restart/2000/restart/5000/restart/10000 | Out-Null
Start-Service ClubPassDb
$env:PGPASSWORD = $dbPassword
try {
  $pgArgs = @('-h', '127.0.0.1', '-p', "$Port", '-U', 'clubpass')
  for ($i = 0; $i -lt 30; $i++) { & (Join-Path $Pg 'pg_isready.exe') @pgArgs -d postgres | Out-Null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 1 }
  $exists = & (Join-Path $Pg 'psql.exe') @pgArgs -d postgres -Atc "select 1 from pg_database where datname='clubpass'"
  if ($exists -ne '1') { Invoke-Checked (Join-Path $Pg 'createdb.exe') ($pgArgs + 'clubpass') }
} finally { Remove-Item Env:PGPASSWORD }

if (-not (Get-Service ClubPassServer -ErrorAction SilentlyContinue)) {
  sc.exe create ClubPassServer binPath= "`"$Exe`"" start= auto depend= ClubPassDb DisplayName= "ClubPass Glavniy server" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Xizmat yaratilmadi' }
}
sc.exe description ClubPassServer "ClubPass: klub serveri va admin panel (kompyuterlar shunga ulanadi)" | Out-Null
sc.exe failure ClubPassServer reset= 0 actions= restart/2000/restart/5000/restart/10000 | Out-Null

# Faqat lokal tarmoqdan: panel, agentlar, kameralar
Get-NetFirewallRule -Group 'ClubPassServer' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -Group 'ClubPassServer' -DisplayName 'ClubPass server (TCP)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 80, 443, 4000, 8554, 8189 -RemoteAddress LocalSubnet | Out-Null
New-NetFirewallRule -Group 'ClubPassServer' -DisplayName 'ClubPass server (UDP)' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 8189 -RemoteAddress LocalSubnet | Out-Null

# Glavniy uxlasa butun klub to'xtaydi
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0

Start-Service ClubPassServer
Write-Host 'Server ishga tushmoqda (birinchi marta 1-2 daqiqa)...'
$ok = $false
for ($i = 0; $i -lt 120 -and -not $ok; $i++) {
  Start-Sleep 2
  try { $ok = (Invoke-WebRequest 'http://127.0.0.1:4000/health' -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { }
}
if (-not $ok) { throw "Server ishga tushmadi. Loglar: $Data\logs" }
$ip = (& $Exe ip | Select-Object -Last 1)

# Panel shu kompyuterda ogohlantirishsiz ochilsin
$ca = Join-Path $Data 'caddy\pki\authorities\local\root.crt'
for ($i = 0; $i -lt 30 -and -not (Test-Path $ca); $i++) { Start-Sleep 1 }
if (Test-Path $ca) { Import-Certificate -FilePath $ca -CertStoreLocation Cert:\LocalMachine\Root | Out-Null }
else { Write-Warning 'Panel sertifikati topilmadi — brauzer ogohlantirishi mumkin' }
$link = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'ClubPass panel.url'
[IO.File]::WriteAllText($link, "[InternetShortcut]`r`nURL=https://localhost/`r`nIconFile=$Exe`r`nIconIndex=0`r`n")

Write-Host ''
Write-Host "TAYYOR. Glavniy IP: $ip" -ForegroundColor Green
Write-Host "  Panel (shu kompyuterda): https://localhost    boshqa kompyuterdan: https://$ip"
if (-not $installed) { Write-Host '  Klubni ochish: https://localhost/register' }
Write-Host "  O'yin kompyuterlari ulanadigan manzil: http://${ip}:4000"
Write-Host "  MUHIM: routerda shu kompyuterga $ip manzilini doimiy qilib qo'ying."
