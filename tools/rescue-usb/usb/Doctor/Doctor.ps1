# Rescue Doctor - kompyuter muammolarini aniqlash va tuzatish.
# Ikki rejim: oddiy Windows ichida (ochiladi, lekin buzuq) va WinPE/Hiren's ichida (Windows ochilmaydi).
# Hisobot USB'dagi Reports\ papkasiga HTML bo'lib yoziladi.
#Requires -Version 5.1
param([switch]$ReportOnly)

$ErrorActionPreference = 'Continue'
$UsbRoot = Split-Path -Parent $PSScriptRoot
$ToolsDir = Join-Path $UsbRoot 'Tools'
$ReportsDir = Join-Path $UsbRoot 'Reports'
New-Item -ItemType Directory -Force -Path $ReportsDir | Out-Null
$IsPE = ($env:SystemDrive -eq 'X:') -or (Test-Path 'HKLM:\SYSTEM\CurrentControlSet\Control\MiniNT')

$Findings = New-Object System.Collections.ArrayList
$Sections = New-Object System.Collections.ArrayList

function Add-Finding([ValidateSet('OK','WARN','FAIL','INFO')]$Level, [string]$Area, [string]$Text, [string]$Fix = '') {
  [void]$Findings.Add([pscustomobject]@{ Level = $Level; Area = $Area; Text = $Text; Fix = $Fix })
  $color = @{ OK = 'Green'; WARN = 'Yellow'; FAIL = 'Red'; INFO = 'Gray' }[$Level]
  Write-Host ("[{0,-4}] {1}: {2}" -f $Level, $Area, $Text) -ForegroundColor $color
}
function Add-Section([string]$Title, $Data) {
  $text = if ($Data -is [string]) { $Data } else { ($Data | Out-String -Width 200) }
  [void]$Sections.Add([pscustomobject]@{ Title = $Title; Text = $text.Trim() })
}
function Try-Run([scriptblock]$Block) { try { & $Block } catch { $null } }
function Confirm-Action([string]$Text) {
  $a = Read-Host "$Text  [h/Y = ha, boshqa = yo'q]"
  return $a -match '^(h|ha|y|yes)$'
}

# ---------------- Umumiy: apparat va disk ----------------
function Test-Hardware {
  Write-Host "`n== Apparat ==" -ForegroundColor Cyan
  $cs = Try-Run { Get-CimInstance Win32_ComputerSystem }
  $cpu = Try-Run { Get-CimInstance Win32_Processor | Select-Object -First 1 }
  $bios = Try-Run { Get-CimInstance Win32_BIOS }
  $board = Try-Run { Get-CimInstance Win32_BaseBoard }
  $ramGb = if ($cs) { [math]::Round($cs.TotalPhysicalMemory / 1GB, 1) } else { 0 }
  Add-Section 'Kompyuter' ([pscustomobject]@{
    Ishlab_chiqaruvchi = $cs.Manufacturer; Model = $cs.Model; Plata = "$($board.Manufacturer) $($board.Product)"
    CPU = $cpu.Name; RAM_GB = $ramGb; BIOS = "$($bios.SMBIOSBIOSVersion) ($($bios.ReleaseDate))"
  } | Format-List)
  if ($ramGb -gt 0 -and $ramGb -lt 4) { Add-Finding WARN 'RAM' "Operativ xotira kam: $ramGb GB" "RAM qo'shing yoki slotlarni tekshiring (Memtest86+)" }
  $sticks = Try-Run { Get-CimInstance Win32_PhysicalMemory }
  if ($sticks) { Add-Section 'RAM planka(lar)' ($sticks | Select-Object BankLabel, DeviceLocator, @{n='GB';e={[math]::Round($_.Capacity/1GB)}}, Speed, Manufacturer, PartNumber | Format-Table -AutoSize) }

  $temps = Try-Run { Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop }
  foreach ($t in @($temps)) {
    if (-not $t) { continue }
    $c = [math]::Round($t.CurrentTemperature / 10 - 273.15)
    if ($c -ge 90) { Add-Finding FAIL 'Harorat' "$($t.InstanceName): $c C - juda issiq" "Changni tozalang, termopastani almashtiring, sovutgichlarni tekshiring" }
    elseif ($c -ge 80) { Add-Finding WARN 'Harorat' "$($t.InstanceName): $c C" "Sovutishni tekshiring" }
  }
}

function Test-Disks {
  Write-Host "`n== Disklar ==" -ForegroundColor Cyan
  $pd = Try-Run { Get-PhysicalDisk -ErrorAction Stop }
  if ($pd) {
    $rows = foreach ($d in $pd) {
      $r = Try-Run { $d | Get-StorageReliabilityCounter -ErrorAction Stop }
      if ($d.HealthStatus -ne 'Healthy') { Add-Finding FAIL 'Disk' "$($d.FriendlyName): holati $($d.HealthStatus) ($($d.OperationalStatus))" "Ma'lumotlarni zudlik bilan nusxalang va diskni almashtiring" }
      if ($r) {
        if ($r.Wear -ge 90) { Add-Finding FAIL 'Disk' "$($d.FriendlyName): SSD yeyilishi $($r.Wear)%" "SSD'ni almashtiring" }
        elseif ($r.Wear -ge 70) { Add-Finding WARN 'Disk' "$($d.FriendlyName): SSD yeyilishi $($r.Wear)%" "Almashtirishni rejalashtiring" }
        if ($r.ReadErrorsUncorrected -gt 0) { Add-Finding FAIL 'Disk' "$($d.FriendlyName): tuzatilmagan o'qish xatolari $($r.ReadErrorsUncorrected)" "Disk buzilmoqda - ma'lumotni nusxalang" }
        if ($r.Temperature -ge 60) { Add-Finding WARN 'Disk' "$($d.FriendlyName): harorat $($r.Temperature) C" "Disk sovutilishini tekshiring" }
      }
      [pscustomobject]@{ Nomi = $d.FriendlyName; Turi = $d.MediaType; Shina = $d.BusType; GB = [math]::Round($d.Size/1GB)
        Holat = $d.HealthStatus; Harorat = $r.Temperature; Yeyilish = $r.Wear; OqishXato = $r.ReadErrorsUncorrected; Soat = $r.PowerOnHours }
    }
    Add-Section 'Fizik disklar' ($rows | Format-Table -AutoSize)
    if (-not @($pd | Where-Object HealthStatus -ne 'Healthy')) { Add-Finding OK 'Disk' "Barcha fizik disklar sog'lom ko'rinadi (to'liq SMART uchun Tools\CrystalDiskInfo)" }
  } else {
    Add-Finding INFO 'Disk' "Get-PhysicalDisk ishlamadi - Tools\CrystalDiskInfo bilan SMART'ni ko'ring"
  }
  $vols = Try-Run { Get-Volume -ErrorAction Stop | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' } }
  foreach ($v in @($vols)) {
    if (-not $v -or $v.Size -le 0) { continue }
    $pct = [math]::Round($v.SizeRemaining / $v.Size * 100)
    if ($pct -lt 5) { Add-Finding FAIL 'Joy' "$($v.DriveLetter): bo'sh joy $pct% ($([math]::Round($v.SizeRemaining/1GB,1)) GB)" "Vaqtinchalik fayllarni tozalang (menyu: 4)" }
    elseif ($pct -lt 12) { Add-Finding WARN 'Joy' "$($v.DriveLetter): bo'sh joy $pct%" "Tozalash tavsiya etiladi" }
    if ($v.HealthStatus -and $v.HealthStatus -ne 'Healthy') { Add-Finding FAIL 'Fayl tizimi' "$($v.DriveLetter): $($v.HealthStatus)" "chkdsk $($v.DriveLetter): /f (menyu: 3)" }
  }
  if ($vols) { Add-Section 'Bo''limlar' ($vols | Select-Object DriveLetter, FileSystemLabel, FileSystem, @{n='GB';e={[math]::Round($_.Size/1GB)}}, @{n='BoshGB';e={[math]::Round($_.SizeRemaining/1GB,1)}}, HealthStatus | Format-Table -AutoSize) }
}

# ---------------- Windows ichida ----------------
function Test-Live {
  Write-Host "`n== Windows ==" -ForegroundColor Cyan
  $os = Get-CimInstance Win32_OperatingSystem
  $up = (Get-Date) - $os.LastBootUpTime
  Add-Section 'Windows' ([pscustomobject]@{ Tizim = $os.Caption; Versiya = "$($os.Version) build $($os.BuildNumber)"; Ishlayapti = "{0} kun {1} soat" -f $up.Days, $up.Hours; Nomi = $env:COMPUTERNAME } | Format-List)
  $freeRam = [math]::Round($os.FreePhysicalMemory / $os.TotalVisibleMemorySize * 100)
  if ($freeRam -lt 10) { Add-Finding WARN 'RAM' "Bo'sh RAM $freeRam%" "Og'ir jarayonlarni ko'ring (Tools\Sysinternals\procexp64.exe)" }

  # BSOD va kutilmagan o'chishlar
  $since = (Get-Date).AddDays(-14)
  $bug = @(Try-Run { Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = 1001; ProviderName = 'Microsoft-Windows-WER-SystemErrorReporting'; StartTime = $since } -ErrorAction Stop })
  $kp = @(Try-Run { Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = 41; StartTime = $since } -ErrorAction Stop })
  if ($bug.Count) { Add-Finding FAIL 'BSOD' "Oxirgi 14 kunda $($bug.Count) ta ko'k ekran. Oxirgisi: $(($bug[0].Message -split "`n")[0])" "Minidump'ni Tools\BlueScreenView bilan oching; ko'pincha drayver yoki RAM" }
  if ($kp.Count) { Add-Finding WARN 'Quvvat' "Oxirgi 14 kunda $($kp.Count) marta kutilmagan o'chish (Kernel-Power 41)" "Blok pitaniya, rozetka, qizish yoki BSOD'ni tekshiring" }
  if (-not $bug.Count -and -not $kp.Count) { Add-Finding OK 'Barqarorlik' "Oxirgi 14 kunda BSOD yoki kutilmagan o'chish yo'q" }
  $dumps = @(Get-ChildItem "$env:SystemRoot\Minidump" -Filter *.dmp -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 10)
  if ($dumps.Count) {
    $dst = Join-Path $ReportsDir "$env:COMPUTERNAME-minidump"; New-Item -ItemType Directory -Force $dst | Out-Null
    $dumps | Copy-Item -Destination $dst -Force -ErrorAction SilentlyContinue
    Add-Finding INFO 'BSOD' "$($dumps.Count) ta minidump USB'ga nusxalandi: Reports\$env:COMPUTERNAME-minidump"
  }
  $errs = Try-Run { Get-WinEvent -FilterHashtable @{ LogName = 'System'; Level = 1, 2; StartTime = (Get-Date).AddDays(-3) } -MaxEvents 300 -ErrorAction Stop }
  if ($errs) { Add-Section 'Tizim xatolari (3 kun, eng ko''p takrorlangan)' ($errs | Group-Object ProviderName, Id | Sort-Object Count -Descending | Select-Object -First 12 Count, Name, @{n='Xabar';e={ ($_.Group[0].Message -split "`n")[0] }} | Format-Table -AutoSize -Wrap) }

  # Qurilmalar
  $bad = @(Try-Run { Get-PnpDevice -PresentOnly -ErrorAction Stop | Where-Object { $_.Status -in 'Error', 'Degraded', 'Unknown' } })
  if ($bad.Count) {
    Add-Finding WARN 'Drayver' "$($bad.Count) ta qurilmada muammo: $(($bad | Select-Object -First 5 -ExpandProperty FriendlyName) -join ', ')" "Drayverlarni o'rnating (menyu: 7 - Snappy Driver Installer)"
    Add-Section 'Muammoli qurilmalar' ($bad | Select-Object Status, Class, FriendlyName, InstanceId | Format-Table -AutoSize)
  } else { Add-Finding OK 'Drayver' "Qurilma menejerida xato yo'q" }
  $gpu = Try-Run { Get-CimInstance Win32_VideoController }
  foreach ($g in @($gpu)) { if ($g -and $g.Name -match 'Basic Display|Standard VGA') { Add-Finding FAIL 'Video' "Videokarta drayveri o'rnatilmagan ($($g.Name))" "NVIDIA/AMD/Intel drayverini o'rnating (menyu: 7)" } }

  Test-Network
  Test-Services
  # Kutilayotgan qayta yuklash
  if ((Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')) {
    Add-Finding WARN 'Yangilanish' "Windows qayta yuklashni kutyapti" "Kompyuterni qayta yoqing"
  }
  # Vaqt
  $w32 = Try-Run { w32tm /stripchart /computer:time.windows.com /samples:1 /dataonly 2>$null | Select-Object -Last 1 }
  if ($w32 -match ',\s*([+-]?\d+\.\d+)s') { $off = [math]::Abs([double]$Matches[1]); if ($off -gt 120) { Add-Finding WARN 'Vaqt' "Soat $([math]::Round($off)) s farq qiladi" "BIOS batareyasini (CR2032) tekshiring; w32tm /resync" } }
  # Ishga tushadigan dasturlar
  $run = @(Try-Run { Get-CimInstance Win32_StartupCommand })
  if ($run.Count -gt 15) { Add-Finding WARN 'Tezlik' "Avtoyuklashda $($run.Count) ta dastur" "Tools\Sysinternals\Autoruns64.exe bilan keraksizlarini o'chiring" }
  $top = Get-Process | Sort-Object CPU -Descending | Select-Object -First 8 Name, Id, @{n='CPU_s';e={[math]::Round($_.CPU)}}, @{n='RAM_MB';e={[math]::Round($_.WorkingSet64/1MB)}}
  Add-Section 'Eng og''ir jarayonlar' ($top | Format-Table -AutoSize)
  # Antivirus
  $av = Try-Run { Get-MpComputerStatus -ErrorAction Stop }
  if ($av -and -not $av.RealTimeProtectionEnabled) { Add-Finding INFO 'Xavfsizlik' "Defender real vaqt himoyasi o'chiq" }
  if ($av -and $av.AntivirusSignatureAge -gt 14) { Add-Finding INFO 'Xavfsizlik' "Defender bazasi $($av.AntivirusSignatureAge) kun eski" }
}

function Test-Network {
  Write-Host "`n== Tarmoq ==" -ForegroundColor Cyan
  $ad = @(Try-Run { Get-NetAdapter -Physical -ErrorAction Stop })
  if (-not $ad.Count) { Add-Finding FAIL 'Tarmoq' "Fizik tarmoq adapteri topilmadi" "LAN/Wi-Fi drayverini o'rnating (menyu: 7)"; return }
  Add-Section 'Tarmoq adapterlari' ($ad | Select-Object Name, InterfaceDescription, Status, LinkSpeed, MacAddress | Format-Table -AutoSize)
  if (-not @($ad | Where-Object Status -eq 'Up').Count) { Add-Finding FAIL 'Tarmoq' "Hech bir adapter ulanmagan (kabel/Wi-Fi)" "Kabelni, switch portini, adapter yoqilganini tekshiring"; return }
  $cfg = @(Try-Run { Get-NetIPConfiguration -ErrorAction Stop | Where-Object { $_.NetAdapter.Status -eq 'Up' } })
  foreach ($c in $cfg) {
    $ip = $c.IPv4Address.IPAddress
    if ($ip -like '169.254.*') { Add-Finding FAIL 'Tarmoq' "$($c.InterfaceAlias): IP olinmadi ($ip)" "Router DHCP'ni tekshiring yoki tarmoqni tiklang (menyu: 1)" }
    $gw = $c.IPv4DefaultGateway.NextHop
    if ($gw) {
      if (Test-Connection $gw -Count 2 -Quiet) { Add-Finding OK 'Tarmoq' "$($c.InterfaceAlias): $ip, router $gw javob beryapti" }
      else { Add-Finding FAIL 'Tarmoq' "Router $gw javob bermayapti" "Kabel/switch/routerni tekshiring" }
    } elseif ($ip -and $ip -notlike '169.254.*') { Add-Finding WARN 'Tarmoq' "$($c.InterfaceAlias): asosiy shlyuz yo'q" "IP sozlamalarini tekshiring" }
  }
  $inet = Test-Connection 1.1.1.1 -Count 2 -Quiet
  $dns = [bool](Try-Run { Resolve-DnsName google.com -ErrorAction Stop })
  if (-not $inet) { Add-Finding FAIL 'Internet' "Internetga chiqish yo'q (1.1.1.1 javob bermadi)" "Provayder/routerni tekshiring" }
  elseif (-not $dns) { Add-Finding FAIL 'DNS' "Internet bor, lekin DNS ishlamayapti" "Tarmoqni tiklang (menyu: 1) yoki DNS 1.1.1.1 / 8.8.8.8 qo'ying" }
  else { Add-Finding OK 'Internet' "Internet va DNS ishlayapti" }
  $proxy = Try-Run { (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings').ProxyEnable }
  if ($proxy -eq 1) { Add-Finding WARN 'Tarmoq' "Proxy yoqilgan (virus belgisi bo'lishi mumkin)" "Kerak bo'lmasa o'chiring (menyu: 1)" }
}

function Test-Services {
  Write-Host "`n== Xizmatlar ==" -ForegroundColor Cyan
  foreach ($n in 'Dhcp', 'Dnscache', 'EventLog', 'Winmgmt', 'AudioSrv', 'BFE', 'mpssvc') {
    $s = Get-Service $n -ErrorAction SilentlyContinue
    if ($s -and $s.Status -ne 'Running' -and $s.StartType -ne 'Disabled') { Add-Finding WARN 'Xizmat' "$($s.DisplayName) ishlamayapti" "Start-Service $n" }
    if ($s -and $s.StartType -eq 'Disabled') { Add-Finding WARN 'Xizmat' "$($s.DisplayName) o'chirib qo'yilgan" "Set-Service $n -StartupType Automatic" }
  }
  # ClubPass agent (kompyuter klublari uchun)
  $cp = Get-Service ClubPass -ErrorAction SilentlyContinue
  if ($cp) {
    if ($cp.Status -eq 'Running') { Add-Finding OK 'ClubPass' "ClubPass agent xizmati ishlayapti" }
    else { Add-Finding FAIL 'ClubPass' "ClubPass agent xizmati to'xtagan ($($cp.Status))" "Xizmatni qayta ishga tushiring (menyu: 5)" }
    $cfg = Join-Path $env:ProgramData 'ClubPass\agent.json'
    if (-not (Test-Path $cfg)) { Add-Finding WARN 'ClubPass' "agent.json yo'q - kompyuter klubga ulanmagan" "Admin paneldan 'Kompyuter qo'shish' bilan ulang" }
    $log = Get-ChildItem (Join-Path $env:ProgramData 'ClubPass') -Recurse -Filter *.log -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($log) { Add-Section "ClubPass log ($($log.Name), oxirgi 40 qator)" ((Get-Content $log.FullName -Tail 40 -ErrorAction SilentlyContinue) -join "`n") }
  }
}

# ---------------- WinPE: o'chiq Windows'ni tekshirish ----------------
function Get-OfflineWindows {
  Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -ne 'X:\' -and (Test-Path (Join-Path $_.Root 'Windows\System32\config\SYSTEM')) } | ForEach-Object { $_.Root.TrimEnd('\') }
}

function Test-Offline {
  Write-Host "`n== O'rnatilgan Windows (oflayn) ==" -ForegroundColor Cyan
  $wins = @(Get-OfflineWindows)
  if (-not $wins.Count) {
    Add-Finding FAIL 'Windows' "Diskda Windows topilmadi" "Disk BIOS'da ko'rinyaptimi? Ko'rinmasa - kabel/disk nosoz. Ko'rinsa, lekin bo'lim yo'q - Tools ichidagi DMDE/Hiren's 'Partition' vositalari bilan bo'limni tiklang yoki Windows'ni qayta o'rnating"
    return
  }
  foreach ($w in $wins) {
    $ver = Try-Run { (Get-Item "$w\Windows\System32\ntoskrnl.exe").VersionInfo.ProductVersion }
    Add-Finding INFO 'Windows' "Topildi: $w\Windows (yadro $ver)"
    if (Test-Path "$w\Windows\WinSxS\pending.xml") { Add-Finding FAIL 'Yangilanish' "${w}: chala qolgan Windows yangilanishi (pending.xml) - yuklanish siklining tez-tez sababi" "Chala yangilanishni bekor qilish (menyu: P3)" }
    $dumps = @(Get-ChildItem "$w\Windows\Minidump" -Filter *.dmp -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 10)
    if ($dumps.Count) {
      $dst = Join-Path $ReportsDir ("offline-" + (Get-Date -Format yyyyMMdd-HHmm) + "-minidump"); New-Item -ItemType Directory -Force $dst | Out-Null
      $dumps | Copy-Item -Destination $dst -Force
      Add-Finding WARN 'BSOD' "$($dumps.Count) ta minidump bor, oxirgisi $($dumps[0].LastWriteTime). USB'ga nusxalandi" "BlueScreenView bilan sababchi drayverni ko'ring"
    }
    $evtx = "$w\Windows\System32\winevt\Logs\System.evtx"
    if (Test-Path $evtx) {
      $ev = Try-Run { Get-WinEvent -Path $evtx -FilterXPath "*[System[(Level=1 or Level=2)]]" -MaxEvents 200 -ErrorAction Stop }
      if ($ev) { Add-Section "$w - oxirgi tizim xatolari" ($ev | Group-Object ProviderName, Id | Sort-Object Count -Descending | Select-Object -First 12 Count, Name, @{n='Oxirgi';e={$_.Group[0].TimeCreated}}, @{n='Xabar';e={ ($_.Group[0].Message -split "`n")[0] }} | Format-Table -AutoSize -Wrap) }
      $bc = Try-Run { Get-WinEvent -Path $evtx -FilterXPath "*[System[(EventID=1001 or EventID=41)]]" -MaxEvents 5 -ErrorAction Stop }
      if ($bc) { Add-Section "$w - BSOD / kutilmagan o'chishlar" ($bc | Select-Object TimeCreated, Id, @{n='Xabar';e={ ($_.Message -split "`n")[0] }} | Format-Table -AutoSize -Wrap) }
    }
    $sys = Get-Item "$w\Windows\System32\config\SYSTEM" -ErrorAction SilentlyContinue
    if ($sys -and $sys.Length -lt 1MB) { Add-Finding FAIL 'Reyestr' "$w SYSTEM reyestri shubhali kichik ($($sys.Length) bayt)" "RegBack yoki tiklash nuqtasidan tiklang" }
    $q = Try-Run { & chkdsk.exe $w 2>&1 | Out-String }
    if ($q -match 'found problems|found errors|corrupt|xato|ошибк') { Add-Finding FAIL 'Fayl tizimi' "$w da fayl tizimi xatolari bor" "chkdsk $w /f (menyu: 3)" }
    elseif ($q) { Add-Finding OK 'Fayl tizimi' "${w}: chkdsk (faqat o'qish) xato topmadi" }
  }
  $bcd = Try-Run { & bcdedit.exe /enum all 2>&1 | Out-String }
  if (-not $bcd -or $bcd -match 'could not be opened|cannot find|не удается') {
    Add-Finding FAIL 'Yuklovchi' "Windows yuklovchisi (BCD) topilmadi yoki buzilgan" "Yuklovchini qayta yaratish (menyu: P1)"
  } else { Add-Section 'BCD (yuklovchi)' $bcd }
}

# ---------------- Tuzatishlar ----------------
function Fix-Network {
  ipconfig /flushdns | Out-Null
  netsh winsock reset | Out-Null
  netsh int ip reset | Out-Null
  Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' ProxyEnable 0 -ErrorAction SilentlyContinue
  ipconfig /release | Out-Null; ipconfig /renew | Out-Null
  Write-Host "Tarmoq tiklandi. To'liq kuchga kirishi uchun qayta yuklang." -ForegroundColor Green
}
function Fix-SystemFiles {
  DISM /Online /Cleanup-Image /RestoreHealth
  sfc /scannow
}
function Fix-Chkdsk([string]$Drive) {
  if ($IsPE) { chkdsk $Drive /f /x } else { Write-Host "Tizim diskini tekshirish keyingi yoqilishda bo'ladi."; cmd /c "echo Y| chkdsk $Drive /f /r" }
}
function Fix-Temp {
  $paths = "$env:TEMP\*", "$env:SystemRoot\Temp\*", "$env:SystemRoot\SoftwareDistribution\Download\*", "$env:LOCALAPPDATA\Microsoft\Windows\INetCache\*"
  foreach ($p in $paths) { Remove-Item $p -Recurse -Force -ErrorAction SilentlyContinue }
  Clear-RecycleBin -Force -ErrorAction SilentlyContinue
  DISM /Online /Cleanup-Image /StartComponentCleanup | Out-Null
  Write-Host "Vaqtinchalik fayllar tozalandi." -ForegroundColor Green
}
function Fix-ClubPass {
  $s = Get-Service ClubPass -ErrorAction SilentlyContinue
  if (-not $s) {
    $inst = Get-ChildItem (Join-Path $ToolsDir 'ClubPass') -Filter 'ClubPass-ulash*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($inst) { Start-Process $inst.FullName -Wait } else { Write-Host "Agent o'rnatilmagan. Tools\ClubPass papkasiga ClubPass-ulash.exe qo'ying." -ForegroundColor Yellow }
    return
  }
  Set-Service ClubPass -StartupType Automatic
  Restart-Service ClubPass -Force
  Start-Sleep 3; Get-Service ClubPass | Format-Table -AutoSize
}
function Fix-WindowsUpdate {
  'wuauserv', 'bits', 'cryptsvc' | ForEach-Object { Stop-Service $_ -Force -ErrorAction SilentlyContinue }
  $t = Get-Date -Format yyyyMMddHHmm
  Rename-Item "$env:SystemRoot\SoftwareDistribution" "SoftwareDistribution.old$t" -ErrorAction SilentlyContinue
  Rename-Item "$env:SystemRoot\System32\catroot2" "catroot2.old$t" -ErrorAction SilentlyContinue
  'cryptsvc', 'bits', 'wuauserv' | ForEach-Object { Start-Service $_ -ErrorAction SilentlyContinue }
  Write-Host "Windows Update komponentlari tiklandi." -ForegroundColor Green
}
function Start-Tool([string]$Rel) {
  $p = Join-Path $ToolsDir $Rel
  if (Test-Path $p) { Start-Process $p } else { Write-Host "Topilmadi: Tools\$Rel" -ForegroundColor Yellow }
}

function Select-OfflineWindows {
  $wins = @(Get-OfflineWindows)
  if (-not $wins.Count) { Write-Host "Windows topilmadi"; return $null }
  if ($wins.Count -eq 1) { return $wins[0] }
  for ($i = 0; $i -lt $wins.Count; $i++) { Write-Host "  $($i+1). $($wins[$i])\Windows" }
  $n = [int](Read-Host 'Qaysi biri') - 1
  return $wins[$n]
}
function Fix-Boot {
  $w = Select-OfflineWindows; if (-not $w) { return }
  $efi = Try-Run { Get-Partition -ErrorAction Stop | Where-Object { $_.GptType -eq '{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}' } | Select-Object -First 1 }
  if ($efi) {
    if (-not $efi.DriveLetter) { $efi | Add-PartitionAccessPath -AccessPath 'S:\' -ErrorAction SilentlyContinue; $letter = 'S:' } else { $letter = "$($efi.DriveLetter):" }
    bcdboot "$w\Windows" /s $letter /f UEFI
  } else {
    bcdboot "$w\Windows" /f ALL
    bootsect /nt60 $w /mbr 2>$null
  }
  Write-Host "Yuklovchi qayta yaratildi. USB'ni chiqarib, kompyuterni qayta yoqing." -ForegroundColor Green
}
function Fix-OfflineSfc {
  $w = Select-OfflineWindows; if (-not $w) { return }
  sfc /scannow /offbootdir="$w\" /offwindir="$w\Windows"
}
function Fix-RevertPending {
  $w = Select-OfflineWindows; if (-not $w) { return }
  DISM /Image:"$w\" /Cleanup-Image /RevertPendingActions
}
function Fix-SafeMode {
  $mode = Read-Host "Keyingi yoqilish: 1 = Xavfsiz rejim, 2 = oddiy rejimga qaytarish"
  if ($mode -eq '1') { bcdedit /set '{default}' safeboot minimal } else { bcdedit /deletevalue '{default}' safeboot }
  bcdedit /set '{default}' recoveryenabled No | Out-Null
}
function Backup-UserFiles {
  $w = Select-OfflineWindows; if (-not $w) { return }
  $dst = Join-Path $UsbRoot ("Backup\" + (Get-Date -Format yyyyMMdd-HHmm))
  Write-Host "Foydalanuvchi fayllari (Desktop, Documents, Pictures, Downloads) $dst ga nusxalanadi."
  Get-ChildItem "$w\Users" -Directory | Where-Object { $_.Name -notin 'Public', 'Default', 'Default User', 'All Users' } | ForEach-Object {
    foreach ($f in 'Desktop', 'Documents', 'Pictures', 'Downloads') {
      $src = Join-Path $_.FullName $f
      if (Test-Path $src) { robocopy $src (Join-Path $dst "$($_.Name)\$f") /E /R:1 /W:1 /NFL /NDL /NP | Out-Null }
    }
  }
  Write-Host "Tayyor: $dst" -ForegroundColor Green
}

# ---------------- Hisobot ----------------
function Write-Report {
  $enc = { param($s) [System.Net.WebUtility]::HtmlEncode([string]$s) }
  $name = if ($IsPE) { 'OFFLINE-' + (Try-Run { (Get-CimInstance Win32_ComputerSystem).Model }) } else { $env:COMPUTERNAME }
  $name = ($name -replace '[^\w\-]', '_')
  $file = Join-Path $ReportsDir ("$name-" + (Get-Date -Format yyyyMMdd-HHmm) + '.html')
  $rows = ($Findings | Sort-Object @{e={ @{FAIL=0;WARN=1;INFO=2;OK=3}[$_.Level] }} | ForEach-Object {
    "<tr class='$($_.Level)'><td>$($_.Level)</td><td>$(& $enc $_.Area)</td><td>$(& $enc $_.Text)</td><td>$(& $enc $_.Fix)</td></tr>" }) -join "`n"
  $secs = ($Sections | ForEach-Object { "<h3>$(& $enc $_.Title)</h3><pre>$(& $enc $_.Text)</pre>" }) -join "`n"
  $fail = @($Findings | Where-Object Level -eq 'FAIL').Count; $warn = @($Findings | Where-Object Level -eq 'WARN').Count
  $mode = if ($IsPE) { 'WinPE (Windows ochilmagan holda)' } else { 'Windows ichida' }
  @"
<!DOCTYPE html><html lang="uz"><head><meta charset="utf-8"><title>Diagnostika - $name</title>
<style>body{font:14px Segoe UI,Arial;margin:24px;color:#222}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px;vertical-align:top}
tr.FAIL td:first-child{background:#e53935;color:#fff}tr.WARN td:first-child{background:#fbc02d}tr.OK td:first-child{background:#43a047;color:#fff}tr.INFO td:first-child{background:#90a4ae;color:#fff}
pre{background:#f5f5f5;padding:10px;overflow:auto;font:12px Consolas,monospace}</style></head><body>
<h1>Diagnostika: $name</h1><p>$(Get-Date -Format 'yyyy-MM-dd HH:mm') &middot; Rejim: $mode &middot; <b>$fail</b> jiddiy, <b>$warn</b> ogohlantirish</p>
<table><tr><th>Daraja</th><th>Soha</th><th>Topilgan</th><th>Yechim</th></tr>$rows</table>
<h2>Batafsil</h2>$secs</body></html>
"@ | Set-Content -Path $file -Encoding UTF8
  Write-Host "`nHisobot: $file" -ForegroundColor Cyan
  return $file
}

# ---------------- Asosiy ----------------
Clear-Host
Write-Host "=== Rescue Doctor ===  rejim: $(if ($IsPE) {'WinPE (Windows ochilmagan)'} else {'Windows ichida'})" -ForegroundColor Cyan
Test-Hardware
Test-Disks
if ($IsPE) { Test-Offline } else { Test-Live }
$report = Write-Report
$fails = @($Findings | Where-Object Level -in 'FAIL', 'WARN')
Write-Host "`nXulosa: $(@($Findings | Where-Object Level -eq 'FAIL').Count) jiddiy, $(@($Findings | Where-Object Level -eq 'WARN').Count) ogohlantirish." -ForegroundColor Cyan
if ($ReportOnly) { return }

while ($true) {
  Write-Host "`n--- Tuzatish menyusi ---" -ForegroundColor Cyan
  if ($IsPE) {
    Write-Host " P1  Yuklovchini (BCD) qayta yaratish - 'Boot device not found', qora ekran"
    Write-Host " P2  Tizim fayllarini tiklash (SFC oflayn)"
    Write-Host " P3  Chala Windows yangilanishini bekor qilish - 'Automatic Repair' sikli"
    Write-Host " P4  Xavfsiz rejimda yoqish / oddiy rejimga qaytarish"
    Write-Host " P5  Foydalanuvchi fayllarini USB'ga zaxiralash"
    Write-Host "  3  Diskni tuzatish (chkdsk /f)"
  } else {
    Write-Host "  1  Tarmoqni tiklash (DNS, Winsock, IP, proxy)"
    Write-Host "  2  Tizim fayllarini tiklash (DISM + SFC, 15-40 daqiqa)"
    Write-Host "  3  Diskni tuzatish (chkdsk, qayta yoqishda)"
    Write-Host "  4  Vaqtinchalik fayllarni tozalash"
    Write-Host "  5  ClubPass agentini qayta ishga tushirish / o'rnatish"
    Write-Host "  6  Windows Update'ni tiklash"
  }
  Write-Host "  7  Drayverlar (Snappy Driver Installer)"
  Write-Host "  8  Disk SMART (CrystalDiskInfo)   9  Apparat/haroratlar (HWiNFO)"
  Write-Host "  V  Virus tekshiruvi (KVRT)         R  Hisobotni ochish   Q  Chiqish"
  $c = (Read-Host 'Tanlang').Trim().ToUpper()
  switch ($c) {
    '1'  { if (Confirm-Action 'Tarmoq sozlamalari tiklansinmi?') { Fix-Network } }
    '2'  { if (Confirm-Action 'DISM + SFC ishga tushirilsinmi?') { Fix-SystemFiles } }
    '3'  { $d = Read-Host 'Disk harfi (masalan C:)'; if ($d -match '^[A-Za-z]:?$' -and (Confirm-Action "chkdsk $d /f bajarilsinmi?")) { Fix-Chkdsk ($d.Substring(0,1) + ':') } }
    '4'  { if (Confirm-Action 'Vaqtinchalik fayllar va savat tozalansinmi?') { Fix-Temp } }
    '5'  { Fix-ClubPass }
    '6'  { if (Confirm-Action 'Windows Update keshi tiklansinmi?') { Fix-WindowsUpdate } }
    'P1' { if (Confirm-Action 'Yuklovchi qayta yaratilsinmi?') { Fix-Boot } }
    'P2' { Fix-OfflineSfc }
    'P3' { if (Confirm-Action 'Chala yangilanishlar bekor qilinsinmi?') { Fix-RevertPending } }
    'P4' { Fix-SafeMode }
    'P5' { Backup-UserFiles }
    '7'  { Start-Tool $(if ([Environment]::Is64BitOperatingSystem) { 'SDIO\SDIO_x64.exe' } else { 'SDIO\SDIO.exe' }) }
    '8'  { Start-Tool 'CrystalDiskInfo\DiskInfo64.exe' }
    '9'  { Start-Tool 'HWiNFO\HWiNFO64.exe' }
    'V'  { Start-Tool 'KVRT\KVRT.exe' }
    'R'  { Start-Process $report }
    'Q'  { return }
    default { Write-Host "Noma'lum tanlov" }
  }
}
