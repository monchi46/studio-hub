; ==============================================================================
; Instalador Wizard para Windows (Inno Setup) - YT to MP3 (MonchiHub)
; Genera Output/YTtoMP3-v<version>-Setup.exe con asistente moderno en español.
; ==============================================================================
#ifndef MyAppVersion
  #define MyAppVersion "1.1.0"
#endif
#define MyAppName "YT to MP3"
#define MyAppPublisher "MonchiHub"
#define MyAppExeName "YTtoMP3.exe"

[Setup]
AppId={{8C7E2E4A-4B9D-4F12-9A55-7B19D4E8F301}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} v{#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
OutputDir=..\Output
OutputBaseFilename=YTtoMP3-v{#MyAppVersion}-Setup
SetupIconFile=..\assets\gato.ico
WizardImageFile=..\assets\wizard_banner.bmp
WizardSmallImageFile=..\assets\wizard_small.bmp
WizardImageStretch=yes
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
CloseApplications=force
RestartApplications=yes
DisableWelcomePage=no
DisableDirPage=no
DisableReadyPage=no
UninstallDisplayIcon={app}\gato.ico

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear acceso directo en el Escritorio"; GroupDescription: "Accesos directos:"; Flags: checkedonce

[Files]
Source: "..\dist\YTtoMP3\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\assets\gato.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\gato.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\gato.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Abrir {#MyAppName} ahora"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#MyAppExeName}"; Flags: nowait skipifnotsilent

[Code]
procedure SHChangeNotify(wEventId: Integer; uFlags: Integer; dwItem1: Integer; dwItem2: Integer);
  external 'SHChangeNotify@shell32.dll stdcall';

{ Actualiza el icono del acceso anclado a la barra de tareas (Inno no lo
  recrea) y avisa a Explorer para que suelte el icono viejo de la caché. }
procedure CurStepChanged(CurStep: TSetupStep);
var
  Shell, Link: Variant;
  Pinned: String;
begin
  if CurStep = ssPostInstall then
  begin
    Pinned := ExpandConstant('{userappdata}\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\{#MyAppName}.lnk');
    if FileExists(Pinned) then
    begin
      try
        Shell := CreateOleObject('WScript.Shell');
        Link := Shell.CreateShortcut(Pinned);
        Link.IconLocation := ExpandConstant('{app}\gato.ico') + ',0';
        Link.Save;
      except
      end;
    end;
    SHChangeNotify($08000000, 0, 0, 0); { SHCNE_ASSOCCHANGED }
  end;
end;
