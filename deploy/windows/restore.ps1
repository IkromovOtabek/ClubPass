<# Zaxiradan tiklash (administrator PowerShell): .\restore.ps1 C:\ProgramData\ClubPassServer\backups\clubpass-....zip #>
param([Parameter(Mandatory)][string]$File)
$ErrorActionPreference = 'Stop'
$Exe = Join-Path $env:ProgramFiles 'ClubPassServer\ClubPass.Server.exe'
$File = (Resolve-Path $File).Path
if ((Read-Host "Joriy ma'lumotlar $(Split-Path $File -Leaf) bilan almashtiriladi. Davom etish uchun HA deb yozing") -cne 'HA') { return }
& $Exe backup
if ($LASTEXITCODE -ne 0) { throw 'Joriy bazadan zaxira olinmadi — tiklash bekor qilindi' }
Stop-Service ClubPassServer -Force
try {
  & $Exe restore $File
  if ($LASTEXITCODE -ne 0) { throw "Tiklanmadi — joriy ma'lumotlar o'zgarmadi" }
} finally { Start-Service ClubPassServer }
Write-Host 'Tiklandi'
