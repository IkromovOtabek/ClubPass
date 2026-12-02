<#
  ClubPass agentini o'rnatish (sinov/virtual mashina uchun; ishlab chiqarishda — ClubPass.iss installer).
  Administrator PowerShell'da, publish papkasi ichida ishga tushiriladi:

    # 1) Mavjud PC uchun admin paneldan olingan bir martalik kod (8 belgi):
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server http://192.168.1.10:4000 -Code ABCD2345
    # 2) Klub o'rnatish tokeni: kompyuter "Yangi kompyuterlar"ga tushadi, admin tasdiqlaydi:
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server http://192.168.1.10:4000 -EnrollToken cpe_...
    # 3) Faqat server: ekranda ulanish kodi chiqadi → Admin panel → Kompyuter qo'shish → «Kod bilan ulash»:
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server http://192.168.1.10:4000

  Nima qiladi:
    1. Fayllarni C:\Program Files\ClubPass ga ko'chiradi.
    2. -Code bilan: darhol ro'yxatdan o'tadi (`pair`). Aks holda: ulanish so'rovini yuboradi (`enroll`), xizmat
       admin tasdig'ini kutadi. Kalit/sir DPAPI bilan C:\ProgramData\ClubPass\agent.json'ga yoziladi.
    3. "ClubPass" Windows xizmatini yaratadi (avtomatik start, yiqilsa 1 s'da qayta ishga tushadi) va yoqadi.
  O'chirish: -Uninstall
#>
param(
  [string]$Server,
  [string]$Code,
  [string]$EnrollToken,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:ProgramFiles 'ClubPass'
$DataDir = Join-Path $env:ProgramData 'ClubPass'
$ServiceExe = Join-Path $InstallDir 'ClubPass.Service.exe'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Administrator sifatida ishga tushiring"
}

function Remove-ClubPassService {
  if (Get-Service ClubPass -ErrorAction SilentlyContinue) {
    sc.exe stop ClubPass | Out-Null
    Start-Sleep -Seconds 2
    sc.exe delete ClubPass | Out-Null
  }
  Get-Process ClubPass.Shell -ErrorAction SilentlyContinue | Stop-Process -Force
}

if ($Uninstall) {
  Remove-ClubPassService
  if (Test-Path $ServiceExe) { & $ServiceExe cleanup }
  Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $DataDir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "ClubPass o'chirildi"
  exit 0
}

if (-not $Server) { throw "Foydalanish: install.ps1 -Server <URL> [-Code <KOD> | -EnrollToken <cpe_...>]" }

$source = $PSScriptRoot
if (-not (Test-Path (Join-Path $source 'ClubPass.Service.exe'))) {
  throw "ClubPass.Service.exe shu papkada topilmadi: $source"
}

Remove-ClubPassService
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item (Join-Path $source '*.exe') $InstallDir -Force
Copy-Item (Join-Path $source '*.dll') $InstallDir -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $source '*.json') $InstallDir -Force -ErrorAction SilentlyContinue

# Sozlama papkasi: faqat SYSTEM va administratorlar
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
icacls $DataDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null

if ($Code) {
  & $ServiceExe pair --server $Server --code $Code
} elseif ($EnrollToken) {
  & $ServiceExe enroll --server $Server --token $EnrollToken
} else {
  & $ServiceExe enroll --server $Server
}
if ($LASTEXITCODE -ne 0) { throw "Ro'yxatdan o'tmadi (kod $LASTEXITCODE)" }

sc.exe create ClubPass binPath= "`"$ServiceExe`"" start= auto DisplayName= "ClubPass Agent" | Out-Null
sc.exe description ClubPass "ClubPass: kompyuterni QR orqali ochish va daqiqalik hisob" | Out-Null
sc.exe failure ClubPass reset= 0 actions= restart/1000/restart/1000/restart/1000 | Out-Null
sc.exe start ClubPass | Out-Null
Write-Host "ClubPass o'rnatildi va ishga tushdi. Qulf ekrani bir necha soniyada chiqadi."
