; ClubPass agent installer (Inno Setup 6). Yig'ish: build.ps1 (publish + ISCC).
; O'rnatish paytida server manzili va admin paneldagi bir martalik kod so'raladi.
; Jim o'rnatish: ClubPassAgentSetup.exe /VERYSILENT /SERVER=https://api.clubpass.uz /CODE=ABCD2345

#ifndef Arch
  #define Arch "x64"
#endif
#define AppVersion "0.1.0"

[Setup]
AppId={{6E0B7D52-4C1A-4F0B-9C55-2B1F0C7A1D11}
AppName=ClubPass Agent
AppVersion={#AppVersion}
AppPublisher=ClubPass
DefaultDirName={autopf}\ClubPass
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed={#Arch}compatible
ArchitecturesInstallIn64BitMode={#Arch}compatible
OutputDir=Output
OutputBaseFilename=ClubPassAgentSetup-{#Arch}
Compression=lzma2
SolidCompression=yes
UninstallDisplayName=ClubPass Agent

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\publish\win-{#Arch}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Dirs]
Name: "{commonappdata}\ClubPass"

[Run]
; Sozlama papkasi: faqat SYSTEM va administratorlar
Filename: "icacls.exe"; Parameters: """{commonappdata}\ClubPass"" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F"; Flags: runhidden waituntilterminated
Filename: "sc.exe"; Parameters: "create ClubPass binPath= ""{app}\ClubPass.Service.exe"" start= auto DisplayName= ""ClubPass Agent"""; Flags: runhidden waituntilterminated
Filename: "sc.exe"; Parameters: "failure ClubPass reset= 0 actions= restart/1000/restart/1000/restart/1000"; Flags: runhidden waituntilterminated
Filename: "sc.exe"; Parameters: "start ClubPass"; Flags: runhidden waituntilterminated

[UninstallRun]
Filename: "sc.exe"; Parameters: "stop ClubPass"; Flags: runhidden waituntilterminated; RunOnceId: "StopService"
Filename: "taskkill.exe"; Parameters: "/F /IM ClubPass.Shell.exe"; Flags: runhidden waituntilterminated; RunOnceId: "KillShell"
Filename: "sc.exe"; Parameters: "delete ClubPass"; Flags: runhidden waituntilterminated; RunOnceId: "DeleteService"
Filename: "{app}\ClubPass.Service.exe"; Parameters: "cleanup"; Flags: runhidden waituntilterminated; RunOnceId: "Cleanup"

[UninstallDelete]
Type: filesandordirs; Name: "{commonappdata}\ClubPass"

[Code]
var
  PairPage: TInputQueryWizardPage;

procedure InitializeWizard;
begin
  PairPage := CreateInputQueryPage(wpWelcome,
    'Klubga ulash', 'Server manzili va ro''yxatdan o''tish kodi',
    'Kodni admin panelda oling: Kompyuterlar -> PC -> "Agentni ulash". Kod 10 daqiqa amal qiladi.');
  PairPage.Add('Server manzili:', False);
  PairPage.Add('Kod (8 belgi):', False);
  PairPage.Values[0] := ExpandConstant('{param:SERVER|https://api.clubpass.uz}');
  PairPage.Values[1] := ExpandConstant('{param:CODE|}');
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = PairPage.ID) and ((Trim(PairPage.Values[0]) = '') or (Length(Trim(PairPage.Values[1])) <> 8)) then
  begin
    MsgBox('Server manzili va 8 belgili kodni kiriting.', mbError, MB_OK);
    Result := False;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultCode: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    // Xizmat yaratilishidan oldin ro'yxatdan o'tamiz ([Run] bo'limi ssPostInstall'dan keyin ishlaydi)
    if not Exec(ExpandConstant('{app}\ClubPass.Service.exe'),
        'pair --server "' + Trim(PairPage.Values[0]) + '" --code "' + Trim(PairPage.Values[1]) + '"',
        '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
    begin
      MsgBox('Ro''yxatdan o''tib bo''lmadi (kod ' + IntToStr(ResultCode) + '). Kod to''g''riligini va serverga ulanishni tekshiring, keyin installerni qayta ishga tushiring.', mbCriticalError, MB_OK);
      Abort;
    end;
  end;
end;
