<#
  Agentni yig'ish (Windows): publish (self-contained, bitta exe) + Inno Setup installer.
    powershell -ExecutionPolicy Bypass -File installer\build.ps1 [-Arch x64|arm64] [-NoInstaller]
  macOS/Linux'da publish uchun: apps/agent/installer/publish.sh (installer faqat Windows'da yig'iladi).
#>
param(
  [ValidateSet('x64', 'arm64')][string]$Arch = 'x64',
  [switch]$NoInstaller
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root "publish\win-$Arch"
Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue

dotnet test (Join-Path $root 'tests\ClubPass.Core.Tests') -c Release
if ($LASTEXITCODE -ne 0) { throw 'Testlar o''tmadi' }

foreach ($p in 'ClubPass.Service', 'ClubPass.Shell') {
  dotnet publish (Join-Path $root "src\$p") -c Release -r "win-$Arch" --self-contained `
    -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -p:DebugType=none -o $out
  if ($LASTEXITCODE -ne 0) { throw "$p publish xatosi" }
}
Copy-Item (Join-Path $PSScriptRoot 'install.ps1') $out
# Kameralar relay'i uchun ffmpeg.exe: $env:FFMPEG_EXE yoki installer\ffmpeg\ffmpeg.exe (bo'lmasa video uzatilmaydi)
$ffmpeg = if ($env:FFMPEG_EXE) { $env:FFMPEG_EXE } else { Join-Path $PSScriptRoot 'ffmpeg\ffmpeg.exe' }
if (Test-Path $ffmpeg) { Copy-Item $ffmpeg (Join-Path $out 'ffmpeg.exe') }
else { Write-Warning "ffmpeg.exe topilmadi ($ffmpeg) - kameralar video uzatmaydi" }
Write-Host "Publish: $out"

if (-not $NoInstaller) {
  $iscc = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'
  if (-not (Test-Path $iscc)) { throw "Inno Setup 6 topilmadi ($iscc). https://jrsoftware.org/isdl.php yoki -NoInstaller" }
  & $iscc "/DArch=$Arch" (Join-Path $PSScriptRoot 'ClubPass.iss')
  if ($LASTEXITCODE -ne 0) { throw 'ISCC xatosi' }
}
