#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#define AppKey "{7B0E6C1E-3A54-4F0B-9C55-35112570A001}"

[Setup]
AppId={{#AppKey}
AppName=BMS Happy Newyear
AppVersion={#AppVersion}
AppPublisher=BMS
DefaultDirName={autopf}\Happy-Newyear
DisableProgramGroupPage=yes
DisableDirPage=yes
OutputDir=..\dist
OutputBaseFilename=Happy-Newyear
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\HappyNewyearApp.exe
PrivilegesRequired=admin
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
MinVersion=10.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "th"; MessagesFile: "compiler:Languages\Thai.isl"

[Tasks]
Name: "desktop"; Description: "สร้างไอคอนบนหน้าจอ"
Name: "lan"; Description: "ให้เครื่องอื่นในวง LAN เปิดใช้โปรแกรมนี้ได้ (เปิด Firewall port 3511)"; Flags: unchecked

[Files]
Source: "..\build\stage\*"; DestDir: "{app}"; Excludes: "\node"; Flags: recursesubdirs ignoreversion
; มี Node.js 18 ขึ้นไปในเครื่องแล้ว ให้ข้าม
Source: "..\build\stage\node\*"; DestDir: "{app}\node"; Flags: ignoreversion; Check: NeedNode
Source: "task.ps1"; Flags: dontcopy

[Icons]
Name: "{autoprograms}\BMS Happy Newyear"; Filename: "{app}\HappyNewyearApp.exe"
Name: "{autodesktop}\BMS Happy Newyear"; Filename: "{app}\HappyNewyearApp.exe"; Tasks: desktop

[Run]
Filename: "{app}\HappyNewyearApp.exe"; Description: "เปิดโปรแกรม"; Flags: postinstall nowait skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\installer\task.ps1"" -Action remove"; Flags: runhidden waituntilterminated; RunOnceId: "task"

[Code]
const
  UninstKey = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{#AppKey}_is1';

function InstalledNode: String;
var
  Dir, Ver: String;
begin
  Result := '';
  if RegQueryStringValue(HKLM64, 'SOFTWARE\Node.js', 'InstallPath', Dir) and RegQueryStringValue(HKLM64, 'SOFTWARE\Node.js', 'Version', Ver) then
    if (StrToIntDef(Copy(Ver, 1, Pos('.', Ver) - 1), 0) >= 18) and FileExists(AddBackslash(Dir) + 'node.exe') then
      Result := AddBackslash(Dir) + 'node.exe';
end;

function NeedNode: Boolean;
begin
  Result := InstalledNode = '';
end;

function RunTask(Script, Args: String): Integer;
begin
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -ExecutionPolicy Bypass -File "' + Script + '" ' + Args, '', SW_HIDE, ewWaitUntilTerminated, Result) then
    Result := 9;
end;

{ ลบตัวเดิมก่อนติดตั้งใหม่ ค่าที่ตั้งไว้อยู่ใน ProgramData จึงไม่หาย }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Cmd, Script: String;
  Code, I: Integer;
begin
  Result := '';
  if RegQueryStringValue(HKLM64, UninstKey, 'UninstallString', Cmd) then
  begin
    if not Exec(RemoveQuotes(Cmd), '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, Code) and FileExists(RemoveQuotes(Cmd)) then
    begin
      Result := 'ลบโปรแกรมเดิมไม่สำเร็จ กรุณาลบจาก Settings > Apps แล้วติดตั้งใหม่';
      exit;
    end;
    for I := 1 to 60 do
      if RegKeyExists(HKLM64, UninstKey) then Sleep(500) else break;
  end;
  ExtractTemporaryFile('task.ps1');
  Script := ExpandConstant('{tmp}\task.ps1');
  RunTask(Script, '-Action remove');
  Code := RunTask(Script, '-Action check');
  if Code = 1 then
  begin
    if SuppressibleMsgBox('มีโปรแกรมนี้แบบเดิม (start.bat) เปิดอยู่ ต้องปิดก่อนจึงจะติดตั้งได้' + #13#10 + 'ค่าเชื่อมต่อและตารางเวลาของตัวเดิมจะไม่ถูกย้ายมา ต้องตั้งใหม่ในโปรแกรมที่ติดตั้ง' + #13#10#13#10 + 'ปิดตัวเดิมแล้วติดตั้งต่อหรือไม่', mbConfirmation, MB_YESNO, IDNO) = IDYES then
    begin
      RunTask(Script, '-Action kill');
      Code := RunTask(Script, '-Action check');
    end
    else begin
      Result := 'ยังไม่ได้ติดตั้ง เพราะโปรแกรมตัวเดิมยังเปิดอยู่';
      exit;
    end;
  end;
  if Code = 1 then Result := 'ปิดโปรแกรมตัวเดิมไม่สำเร็จ กรุณาปิดเองแล้วติดตั้งใหม่';
  if Code = 2 then Result := 'port 3511 ถูกโปรแกรมอื่นใช้อยู่ กรุณาปิดโปรแกรมนั้นแล้วติดตั้งใหม่';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Node, Args: String;
begin
  if CurStep <> ssPostInstall then exit;
  Node := InstalledNode;
  if Node = '' then Node := ExpandConstant('{app}\node\node.exe');
  Args := '-Action install -Node "' + Node + '" -App "' + ExpandConstant('{app}') + '"';
  if WizardIsTaskSelected('lan') then Args := Args + ' -Lan';
  if RunTask(ExpandConstant('{app}\installer\task.ps1'), Args) <> 0 then
    SuppressibleMsgBox('ติดตั้งไฟล์แล้ว แต่โปรแกรมเบื้องหลังยังไม่เริ่มทำงาน' + #13#10 + 'กรุณาเปิดเครื่องใหม่ ถ้ายังไม่ได้ให้ดู C:\ProgramData\Happy-Newyear\service.log', mbError, MB_OK, IDOK);
end;
