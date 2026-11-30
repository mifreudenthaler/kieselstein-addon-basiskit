<#
  Stand dieses Tool-Servers in einer Zeile je Angabe (Windows) - fuer die VS-Code-Erweiterung.
  Gegenstueck zu status.sh, gleiche Ausgabe.
#>
$TOOLS = Split-Path -Parent $MyInvocation.MyCommand.Path
function Conf([string]$schluessel, [string]$datei = "$TOOLS\config\tool-server.conf") {
  foreach ($z in Get-Content $datei -ErrorAction SilentlyContinue) {
    if ($z -match "^$schluessel=") { return ($z -replace "^$schluessel=", '') }
  }
  return ''
}
function Datei([string]$p) { if (Test-Path $p) { (Get-Content $p -Raw).Trim() } else { '' } }

Write-Output "basiskit=$(Datei "$TOOLS\config\basiskit-version")"
Write-Output "kieselstein=$(Datei "$TOOLS\config\kieselstein-version")"
Write-Output "stufe=$(Conf 'STUFE')"
Write-Output "versatz=$(Conf 'PORT_VERSATZ')"
$laeuft = Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like "*-Dkieselstein.tools.server=$TOOLS *" -or $_.CommandLine -like "*-Dkieselstein.tools.dir=$TOOLS *" } |
  Select-Object -First 1
Write-Output $(if ($laeuft) { 'laeuft=ja' } else { 'laeuft=nein' })

$M = Conf 'MITGLIED'
Write-Output "mitglied=$M"
$DATEN = $TOOLS
if ($M -and (Test-Path "$TOOLS\mitglieder\$M")) {
  $DATEN = "$TOOLS\mitglieder\$M"
  Write-Output "naechste=$(Conf 'NAECHSTE_STUFE_URL' "$DATEN\mitglied.conf")"
} else {
  Write-Output "naechste=$(Conf 'NAECHSTE_STUFE_URL')"
}
foreach ($w in Get-ChildItem "$DATEN\deployments\*.war" -ErrorAction SilentlyContinue) {
  $n = $w.BaseName
  $z = 'startet'
  if (Test-Path "$($w.FullName).deployed") { $z = 'laeuft' }
  if ((Test-Path $w.FullName -PathType Container) -and (Test-Path "$($w.FullName).deployed")) { $z = 'live' }
  if (Test-Path "$($w.FullName).failed") { $z = 'fehler' }
  if ((Test-Path "$($w.FullName).skipdeploy") -or (Test-Path "$($w.FullName).undeployed")) { $z = 'abgeschaltet' }
  Write-Output "tool=${n}:$z"
}
foreach ($p in Get-ChildItem "$TOOLS\pakete\*.war" -File -ErrorAction SilentlyContinue) {
  Write-Output "paket=$($p.Name)"
}
