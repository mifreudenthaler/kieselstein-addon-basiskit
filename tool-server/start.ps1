<#
  Tool-Server starten (Windows). Liest config\tool-server.conf. Gegenstueck zu start.sh.
    .\start.ps1                 im Vordergrund (z. B. fuer einen Dienst)
    .\start.ps1 -Hintergrund    losgeloest, Ausgabe nach logs\start.out
#>
[CmdletBinding()]
param([switch]$Hintergrund)

$ErrorActionPreference = 'Stop'
$TOOLS = Split-Path -Parent $MyInvocation.MyCommand.Path

function Lies-Conf([string]$datei) {
  $c = @{}
  if (Test-Path $datei) {
    foreach ($z in Get-Content $datei) {
      if ($z -match '^\s*#' -or $z -notmatch '=') { continue }
      $k, $v = $z -split '=', 2
      $c[$k.Trim()] = $v.Trim()
    }
  }
  return $c
}
$conf = Lies-Conf "$TOOLS\config\tool-server.conf"

function Laeuft {
  $null -ne (Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*-Dkieselstein.tools.server=$TOOLS *" -or $_.CommandLine -like "*-Dkieselstein.tools.dir=$TOOLS *" } |
    Select-Object -First 1)
}

if ($Hintergrund) {
  if (Laeuft) { Write-Output 'laeuft bereits'; exit 0 }
  New-Item -ItemType Directory -Force -Path "$TOOLS\logs" | Out-Null
  Start-Process -FilePath 'powershell.exe' `
    -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$TOOLS\start.ps1" `
    -WindowStyle Hidden `
    -RedirectStandardOutput "$TOOLS\logs\start.out" -RedirectStandardError "$TOOLS\logs\start.err" | Out-Null
  Write-Output 'gestartet'
  exit 0
}

# Java wie Kieselstein auf diesem Server. Reihenfolge: Einstellung TOOL_JDK, ein JDK neben
# Kieselstein, das Java des laufenden Kieselstein, JAVA_HOME, java im Pfad.
$JDK = $conf['TOOL_JDK']
if (-not $JDK) {
  $JDK = (Get-ChildItem "$TOOLS\..\dist\jdk*", "$TOOLS\..\jdk*" -Directory -ErrorAction SilentlyContinue |
          Select-Object -First 1 -ExpandProperty FullName)
}
if (-not $JDK) {
  $ksJava = Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*kieselstein-standalone.xml*' } | Select-Object -First 1
  if ($ksJava -and $ksJava.ExecutablePath) { $JDK = Split-Path -Parent (Split-Path -Parent $ksJava.ExecutablePath) }
}
if (-not $JDK -and $env:JAVA_HOME) { $JDK = $env:JAVA_HOME }
if ($JDK) { $env:JAVA_HOME = $JDK }

$naechste = $conf['NAECHSTE_STUFE_URL']
if (-not $naechste) { $naechste = $conf['PRODUKTION_URL'] }
$stufe = if ($conf['STUFE']) { $conf['STUFE'] } else { 'test' }
$mitglied = $conf['MITGLIED']

# Mitglied (nur in der Entwicklung): Tools, Einstellungen und Protokolle aus mitglieder\<id>\.
# Die Toolbox kommt immer aus dem Basiskit dieses Servers.
$DATEN = $TOOLS
if ($mitglied) {
  if ($stufe -ne 'entwicklung') { throw "MITGLIED gibt es nur in der Entwicklung (STUFE=$stufe)." }
  $DATEN = "$TOOLS\mitglieder\$mitglied"
  if (-not (Test-Path "$DATEN\mitglied.conf")) { throw "Mitglied ${mitglied}: $DATEN\mitglied.conf fehlt." }
  foreach ($d in 'deployments', 'archiv', 'config', 'logs') { New-Item -ItemType Directory -Force -Path "$DATEN\$d" | Out-Null }
  Copy-Item "$TOOLS\config\kieselstein-version" "$DATEN\config\" -Force -ErrorAction SilentlyContinue
  $quelle = "$TOOLS\deployments\toolbox.war"
  $ziel = "$DATEN\deployments\toolbox.war"
  if (Test-Path $quelle) {
    $gleich = (Test-Path $ziel) -and -not (Compare-Object (Get-FileHash $quelle).Hash (Get-FileHash $ziel).Hash)
    if (-not $gleich) {
      foreach ($e in 'deployed', 'failed', 'undeployed', 'skipdeploy') { Remove-Item "$ziel.$e" -ErrorAction SilentlyContinue }
      Copy-Item $quelle "$DATEN\deployments\.toolbox.war.neu" -Force
      Move-Item "$DATEN\deployments\.toolbox.war.neu" $ziel -Force
    }
  }
  $naechste = ((Lies-Conf "$DATEN\mitglied.conf")['NAECHSTE_STUFE_URL'])
}

$versatz = if ($conf['PORT_VERSATZ']) { $conf['PORT_VERSATZ'] } else { '200' }
$ksServer = if ($conf['KIESELSTEIN_SERVER']) { $conf['KIESELSTEIN_SERVER'] } else { 'localhost:8080' }

$env:JAVA_OPTS = "-Xms64m -Xmx1024m -Djava.awt.headless=true -Djava.net.preferIPv4Stack=true -Dfile.encoding=UTF8" +
  " -Dkieselstein.tools.server=$TOOLS" +
  " -Dkieselstein.tools.deployments=$DATEN\deployments" +
  " -Dkieselstein.tools.dir=$DATEN" +
  " -Dkieselstein.tools.pakete=$TOOLS\pakete" +
  " -Dkieselstein.tools.mitglied=$mitglied" +
  " -Dkieselstein.tools.stufe=$stufe" +
  " -Dkieselstein.server=$ksServer" +
  " -Dkieselstein.tools.naechste=$naechste" +
  " -Djboss.server.log.dir=$TOOLS\logs"

& "$TOOLS\server\bin\standalone.bat" -c tool-standalone.xml -b 0.0.0.0 "-Djboss.socket.binding.port-offset=$versatz"
