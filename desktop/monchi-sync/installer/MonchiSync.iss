#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

[Setup]
AppId={{8F6C4B2A-2C9B-4D7E-A18F-91A4B2E03419}
AppName=MonchiSync
AppVersion={#AppVersion}
AppPublisher=MonchiHub
AppMutex=Local\MonchiSync_SingleInstance_Mutex
CloseApplications=yes
RestartApplications=no
DefaultDirName={localappdata}\MonchiSync
DefaultGroupName=MonchiSync
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=output
OutputBaseFilename=MonchiSync-Setup-v{#AppVersion}
SetupIconFile=..\assets\gato.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "autostart"; Description: "Iniciar MonchiSync automáticamente con Windows (recomendado)"; GroupDescription: "Opciones:"
Name: "desktopicon"; Description: "Crear acceso directo en el Escritorio"; GroupDescription: "Opciones:"; Flags: unchecked

[Files]
Source: "..\dist\MonchiSync\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\MonchiSync"; Filename: "{app}\MonchiSync.exe"
Name: "{autodesktop}\MonchiSync"; Filename: "{app}\MonchiSync.exe"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "MonchiSync"; ValueData: """{app}\MonchiSync.exe"" --tray"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\MonchiSync.exe"; Description: "Abrir MonchiSync ahora"; Flags: nowait postinstall skipifsilent
