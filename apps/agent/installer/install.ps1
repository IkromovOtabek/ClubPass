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
  Mijoz akkaunti (tavsiya etiladi): -ClientUser ClubPass — oddiy (administrator bo'lmagan) Windows
  foydalanuvchisi yaratiladi va kompyuter yonganda parolsiz o'shanga kiradi (autologon; parol tasodifiy,
  hech kimga ko'rsatilmaydi va LSA sirida saqlanadi). Mijoz administrator akkauntida o'tirmasligi kerak:
  administrator xohlagan himoyani o'chira oladi.
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server https://... -EnrollToken cpe_... -ClientUser ClubPass
  O'chirish: -Uninstall (autologon ham o'chadi; mijoz akkaunti qoladi)
#>
param(
  [string]$Server,
  [string]$Code,
  [string]$EnrollToken,
  [string]$ClientUser,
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

# Autologon paroli LSA sirida (Winlogon'dagi ochiq DefaultPassword o'rniga) — Sysinternals Autologon kabi
$lsaSource = @'
using System;
using System.Runtime.InteropServices;
public static class ClubPassLsa {
  [StructLayout(LayoutKind.Sequential)] struct LSA_UNICODE_STRING { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)] struct LSA_OBJECT_ATTRIBUTES { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
  [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr system, ref LSA_OBJECT_ATTRIBUTES attrs, uint access, out IntPtr handle);
  [DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr handle, ref LSA_UNICODE_STRING key, IntPtr data);
  [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr handle);
  [DllImport("advapi32.dll")] static extern int LsaNtStatusToWinError(uint status);
  static LSA_UNICODE_STRING Str(string s) {
    var u = new LSA_UNICODE_STRING();
    u.Buffer = Marshal.StringToHGlobalUni(s); u.Length = (ushort)(s.Length * 2); u.MaximumLength = (ushort)(s.Length * 2 + 2);
    return u;
  }
  public static void Store(string name, string value) {
    var attrs = new LSA_OBJECT_ATTRIBUTES(); IntPtr policy;
    uint st = LsaOpenPolicy(IntPtr.Zero, ref attrs, 0x00000020, out policy); // POLICY_CREATE_SECRET
    if (st != 0) throw new System.ComponentModel.Win32Exception(LsaNtStatusToWinError(st));
    var key = Str(name); IntPtr dataPtr = IntPtr.Zero; LSA_UNICODE_STRING data;
    try {
      if (value != null) { data = Str(value); dataPtr = Marshal.AllocHGlobal(Marshal.SizeOf(data)); Marshal.StructureToPtr(data, dataPtr, false); }
      st = LsaStorePrivateData(policy, ref key, dataPtr); // dataPtr = null — sir o'chiriladi
      if (st != 0 && value != null) throw new System.ComponentModel.Win32Exception(LsaNtStatusToWinError(st));
    } finally { Marshal.FreeHGlobal(key.Buffer); if (dataPtr != IntPtr.Zero) Marshal.FreeHGlobal(dataPtr); LsaClose(policy); }
  }
}
'@
$WinlogonKey = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
# ARSO ("qayta yoqilgach oxirgi foydalanuvchini o'zi kiritish") autologon'dan ustun: qayta yuklashda
# administrator akkauntini qaytarib kiritadi — mijoz akkaunti bilan o'chiriladi
$PoliciesSystemKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'

# Faqat ClubPass yaratgan akkaunt autologon'ini o'chiradi (boshqa dastur sozlamasiga tegmaydi)
function Disable-ClubPassAutologon {
  $current = (Get-ItemProperty $WinlogonKey -Name DefaultUserName -ErrorAction SilentlyContinue).DefaultUserName
  if (-not $current) { return }
  $u = Get-LocalUser -Name $current -ErrorAction SilentlyContinue
  if (-not $u -or $u.Description -notlike 'ClubPass:*') { return }
  if (-not ('ClubPassLsa' -as [type])) { Add-Type -TypeDefinition $lsaSource }
  [ClubPassLsa]::Store('DefaultPassword', $null)
  Set-ItemProperty $WinlogonKey -Name AutoAdminLogon -Value '0'
  Remove-ItemProperty $WinlogonKey -Name DefaultPassword -ErrorAction SilentlyContinue
  Remove-ItemProperty $PoliciesSystemKey -Name DisableAutomaticRestartSignOn -ErrorAction SilentlyContinue
}

function Set-ClubPassClientAccount([string]$Name) {
  if ($Name -notmatch '^[A-Za-z0-9._-]{1,20}$') { throw "Akkaunt nomi noto'g'ri: $Name" }
  # Tasodifiy 32 belgilik parol — hech qayerda ko'rsatilmaydi
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $plain = [Convert]::ToBase64String($bytes) + 'a1!'
  $secure = ConvertTo-SecureString $plain -AsPlainText -Force
  $user = Get-LocalUser -Name $Name -ErrorAction SilentlyContinue
  if ($user) {
    Set-LocalUser -Name $Name -Password $secure -PasswordNeverExpires $true -UserMayChangePassword $false
    Enable-LocalUser -Name $Name
  } else {
    New-LocalUser -Name $Name -Password $secure -FullName 'ClubPass mijoz' -Description 'ClubPass: mijoz akkaunti (autologon)' `
      -PasswordNeverExpires -UserMayNotChangePassword | Out-Null
  }
  # Faqat oddiy foydalanuvchi: Administrators guruhida bo'lmasin (SID — tilga bog'liq emas)
  $sid = (Get-LocalUser -Name $Name).SID.Value
  Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $Name -ErrorAction SilentlyContinue
  Remove-LocalGroupMember -SID 'S-1-5-32-544' -Member $Name -ErrorAction SilentlyContinue
  if (Get-LocalGroupMember -SID 'S-1-5-32-544' | Where-Object { $_.SID.Value -eq $sid }) {
    throw "$Name administratorlar guruhida qoldi — olib tashlang"
  }
  if (-not ('ClubPassLsa' -as [type])) { Add-Type -TypeDefinition $lsaSource }
  [ClubPassLsa]::Store('DefaultPassword', $plain)
  # Parol haqiqatan ishlashini tekshiramiz (aks holda Windows kirish ekranida qolib ketadi)
  Add-Type -AssemblyName System.DirectoryServices.AccountManagement
  $ctx = New-Object System.DirectoryServices.AccountManagement.PrincipalContext('Machine')
  if (-not $ctx.ValidateCredentials($Name, $plain)) { throw "$Name paroli tekshiruvdan o'tmadi — autologon yoqilmadi" }
  Set-ItemProperty $WinlogonKey -Name AutoAdminLogon -Value '1'
  Set-ItemProperty $WinlogonKey -Name DefaultUserName -Value $Name
  Set-ItemProperty $WinlogonKey -Name DefaultDomainName -Value $env:COMPUTERNAME
  Remove-ItemProperty $WinlogonKey -Name DefaultPassword -ErrorAction SilentlyContinue
  Remove-ItemProperty $WinlogonKey -Name AutoLogonCount -ErrorAction SilentlyContinue
  if (-not (Test-Path $PoliciesSystemKey)) { New-Item -Path $PoliciesSystemKey | Out-Null }
  Set-ItemProperty $PoliciesSystemKey -Name DisableAutomaticRestartSignOn -Value 1 -Type DWord
  $plain = $null
  Write-Host "Mijoz akkaunti '$Name' tayyor: kompyuter yonganda shu akkauntga kiradi (ClubPass ekrani bilan)."
}

if ($Uninstall) {
  Disable-ClubPassAutologon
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
# ClubPass-ulash*.exe ichida klub tokeni bor — Program Files'ga (mijoz o'qiy oladigan joyga) ko'chirilmaydi
Copy-Item (Join-Path $source '*.exe') $InstallDir -Force -Exclude 'ClubPass-ulash*'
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
if ($ClientUser) { Set-ClubPassClientAccount $ClientUser }
Write-Host "ClubPass o'rnatildi va ishga tushdi. Qulf ekrani bir necha soniyada chiqadi."
