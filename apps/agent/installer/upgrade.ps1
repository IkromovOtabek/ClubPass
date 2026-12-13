<#
  ClubPass agentini YANGILASH — allaqachon o'rnatilgan va ro'yxatdan o'tgan kompyuter uchun.
  Kalit/sir (C:\ProgramData\ClubPass\agent.json) saqlanadi, qayta pair/enroll kerak emas.
  Faqat dastur fayllari (C:\Program Files\ClubPass) yangi versiyaga almashtiriladi.

  Qo'lda: Administrator PowerShell'da, yangi publish papkasi ichida:
    powershell -ExecutionPolicy Bypass -File .\upgrade.ps1

  Avtomatik: admin paneldagi «Agentlarni yangilash» — xizmat arxivni yuklab, xeshini tekshiradi va
  shu skriptni SYSTEM nomidan "ClubPassAgentUpdate" vazifasi bilan ishga tushiradi (-LogFile bilan).

  Yangi o'rnatish (hali enroll qilinmagan PC) uchun — install.ps1'dan foydalaning.
#>
param([string]$LogFile)
$ErrorActionPreference = 'Stop'
if ($LogFile) { Start-Transcript -Path $LogFile -Append | Out-Null }
$InstallDir = Join-Path $env:ProgramFiles 'ClubPass'
$src = $PSScriptRoot

try {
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
  # Jarayon yopilgach fayl bir zum band qolishi mumkin — bir necha urinish
  for ($i = 1; $i -le 5; $i++) {
    try {
      Copy-Item (Join-Path $src '*.exe') $InstallDir -Force
      break
    } catch {
      if ($i -eq 5) { throw }
      Start-Sleep -Seconds 2
    }
  }
  Copy-Item (Join-Path $src '*.dll') $InstallDir -Force -ErrorAction SilentlyContinue
  Copy-Item (Join-Path $src '*.json') $InstallDir -Force -ErrorAction SilentlyContinue
  Copy-Item (Join-Path $src '*.ps1') $InstallDir -Force -ErrorAction SilentlyContinue
} finally {
  # Xato bo'lsa ham xizmat qayta yoqiladi (eski yoki yangi fayllar bilan)
  Write-Host "Xizmat ishga tushyapti..."
  sc.exe start ClubPass | Out-Null
  schtasks.exe /Delete /TN ClubPassAgentUpdate /F 2>$null | Out-Null
  Write-Host "Tayyor. Agent qayta ulanadi — versiyani admin panelda tekshiring."
  if ($LogFile) { Stop-Transcript | Out-Null }
}
