param(
  [switch]$Autostart
)

$ErrorActionPreference = 'Stop'
$rootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbsPath = Join-Path $rootDir 'scripts\launch-silent.vbs'
$iconPath = Join-Path $rootDir 'assets\icon.ico'

if (-not (Test-Path $iconPath)) {
  Write-Host '[KI-Hub] Erzeuge App-Icons...'
  & node (Join-Path $rootDir 'scripts\generate-icons.mjs')
}

if (-not (Test-Path (Join-Path $rootDir 'dist\web\index.html'))) {
  Write-Host '[KI-Hub] Baue Frontend...'
  & npm.cmd run build
}

$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$shell = New-Object -ComObject WScript.Shell

function New-AppShortcut([string]$lnkPath) {
  $dir = Split-Path -Parent $lnkPath
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $sc = $shell.CreateShortcut($lnkPath)
  $sc.TargetPath = $wscript
  $sc.Arguments = "`"$vbsPath`""
  $sc.WorkingDirectory = $rootDir
  $sc.IconLocation = "$iconPath,0"
  $sc.Description = 'KI-Hub - Persoenliches KI-OS (1:1 T3 Code, Anki, ToDos & Sprachsteuerung)'
  $sc.Save()
}

# 1. Startmenu-App (sofort ueber Windows-Taste -> "KI-Hub" auffindbar + an Taskleiste anheftbar!)
$startMenuLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\KI-Hub.lnk'
New-AppShortcut $startMenuLnk
Write-Host "[OK] Startmenue-App erstellt: $startMenuLnk"

# 2. Desktop-App-Icon
$desktopDir = [Environment]::GetFolderPath('Desktop')
$desktopLnk = Join-Path $desktopDir 'KI-Hub.lnk'
New-AppShortcut $desktopLnk
Write-Host "[OK] Desktop-App erstellt:    $desktopLnk"

# 3. Optional: Autostart bei Windows-Anmeldung
if ($Autostart) {
  $startupLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\KI-Hub.lnk'
  New-AppShortcut $startupLnk
  Write-Host "[OK] Autostart aktiviert:     $startupLnk"
}

Write-Host ''
Write-Host 'Fertig! Du kannst "KI-Hub" jetzt ueber die Windows-Taste suchen, doppelklicken oder per Rechtsklick an deine Taskleiste anheften (ohne schwarzes Konsolenfenster!).'
