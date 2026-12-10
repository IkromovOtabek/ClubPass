<#
  ClubPass agentini YANGILASH — allaqachon o'rnatilgan va ro'yxatdan o'tgan kompyuter uchun.
  Kalit/sir (C:\ProgramData\ClubPass\agent.json) saqlanadi, qayta pair/enroll kerak emas.
  Faqat dastur fayllari (C:\Program Files\ClubPass) yangi versiyaga almashtiriladi.

  Administrator PowerShell'da, yangi publish papkasi ichida ishga tushiriladi:
    powershell -ExecutionPolicy Bypass -File .\upgrade.ps1

  Yangi o'rnatish (hali enroll qilinmagan PC) uchun — install.ps1'dan foydalaning.
#>
$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:ProgramFiles 'ClubPass'
$src = $PSScriptRoot

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Administrator sifatida ishga tushiring"
}
if (-not (Test-Path (Join-Path $src 'ClubPass.Service.exe'))) {
  throw "ClubPass.Service.exe shu papkada topilmadi: $src"
}
if (-not (Get-Service ClubPass -ErrorAction SilentlyContinue)) {
  throw "ClubPass xizmati topilmadi — bu yangi kompyuter. install.ps1 ishlating."
}

Write-Host "Xizmat to'xtatilyapti..."
sc.exe stop ClubPass | Out-Null
Start-Sleep -Seconds 2
Get-Process ClubPass.Shell, ClubPass.Service -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

Write-Host "Fayllar yangilanyapti..."
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item (Join-Path $src '*.exe') $InstallDir -Force
Copy-Item (Join-Path $src '*.dll') $InstallDir -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $src '*.json') $InstallDir -Force -ErrorAction SilentlyContinue

Write-Host "Xizmat ishga tushyapti..."
sc.exe start ClubPass | Out-Null
Write-Host "Yangilandi. Agent qayta ulanadi — versiyani admin panelda (Zal -> PC) tekshiring."
