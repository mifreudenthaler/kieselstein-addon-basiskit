<#
  Basiskit neben einer Kieselstein-Installation einrichten oder aktualisieren (Windows):
  Tool-Server (WildFly) und Toolbox. Gegenstueck zu einrichten.sh.

    .\einrichten.ps1 <kieselstein-ordner> [-Stufe test] [-KieselsteinServer host:port]
                     [-NaechsteStufe URL] [-PortVersatz 200] [-SchluesselDatei DATEI]
                     [-ClientLib ORDNER]

  Legt neben dist\ und data\ den Ordner tools\ an. Kieselstein selbst wird nicht
  angefasst. Mehrfach aufrufbar: Einstellungen, Tools, Protokolle und Messwerte
  bleiben; Toolbox und Kieselstein-Modul werden auf den Stand dieses Pakets gebracht.
  Am Ende steht eine Zeile "OK ..." - darauf wartet die VS-Code-Erweiterung.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$KieselsteinOrdner,
  [ValidateSet('entwicklung', 'test', 'produktion')][string]$Stufe,
  [string]$KieselsteinServer,
  [string]$NaechsteStufe,
  [string]$PortVersatz,
  [string]$SchluesselDatei,
  [string]$ClientLib
)

$ErrorActionPreference = 'Stop'
$HIER = Split-Path -Parent $MyInvocation.MyCommand.Path
$KS = (Resolve-Path $KieselsteinOrdner).Path

$WILDFLY_VERSION = '41.0.0.Final'
$WILDFLY_ARCHIV = if ($env:WILDFLY_ARCHIV) { $env:WILDFLY_ARCHIV }
                  else { Join-Path $env:LOCALAPPDATA "kieselstein-tool\wildfly-$WILDFLY_VERSION.zip" }
$WILDFLY_URL = "https://github.com/wildfly/wildfly/releases/download/$WILDFLY_VERSION/wildfly-$WILDFLY_VERSION.zip"
$BASISKIT_VERSION = if (Test-Path "$HIER\VERSION") { (Get-Content "$HIER\VERSION" -Raw).Trim() } else { 'entwicklung' }

# Die Toolbox: im Paket neben diesem Skript, im Repo aus dem Gradle-Bau
$TOOLBOX_WAR = "$HIER\toolbox.war"
if (-not (Test-Path $TOOLBOX_WAR)) { $TOOLBOX_WAR = "$HIER\..\toolbox\build\libs\toolbox.war" }
if (-not (Test-Path $TOOLBOX_WAR)) { throw "toolbox.war fehlt (Paket unvollstaendig?)" }

if (-not (Test-Path "$KS\dist\VERSION.txt")) { throw "In $KS liegt kein dist\VERSION.txt - ist das der Kieselstein-Ordner?" }
$KS_VERSION = ((Get-Content "$KS\dist\VERSION.txt" -Raw) -replace '-.*', '').Trim()
$KS_VERSION = ($KS_VERSION -split '\.')[0..2] -join '.'

$TOOLS = "$KS\tools"
$SERVER = "$TOOLS\server"
$CONF = "$TOOLS\config\tool-server.conf"
foreach ($d in 'deployments', 'archiv', 'config', 'logs', 'pakete') { New-Item -ItemType Directory -Force -Path "$TOOLS\$d" | Out-Null }

# 1. Kieselstein-Client-Bibliotheken: aus der Installation selbst (dist\clients)
$aufraeumen = $null
if (-not $ClientLib) {
  $tgz = Get-ChildItem "$KS\dist\clients\kieselstein-client-*.tar.gz" -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $tgz) { throw "Kein Kieselstein-Client unter $KS\dist\clients - bitte -ClientLib angeben" }
  $aufraeumen = Join-Path ([System.IO.Path]::GetTempPath()) ("ks-client-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Force -Path $aufraeumen | Out-Null
  # tar liegt seit Windows 10 bzw. Server 2019 bei
  & tar.exe -xzf $tgz.FullName -C $aufraeumen
  if ($LASTEXITCODE -ne 0) { throw "Der Client liess sich nicht entpacken: $($tgz.FullName)" }
  $ejb = Get-ChildItem "$aufraeumen\*\lib\kieselstein-ejb-*.jar" | Select-Object -First 1
  if (-not $ejb) { throw "Im Client fehlt kieselstein-ejb-*.jar" }
  $ClientLib = $ejb.Directory.FullName
}
if (-not (Get-ChildItem "$ClientLib\kieselstein-ejb-*.jar" -ErrorAction SilentlyContinue)) {
  throw "In $ClientLib fehlt kieselstein-ejb-*.jar"
}

try {
  # 2. WildFly - unveraendert aus dem offiziellen Archiv. Ein Tool-Server einer anderen
  #    WildFly-Version (etwa 26 vor Kieselstein 2.1) kommt ins Archiv; Einstellungen und Tools bleiben.
  if ((Test-Path $SERVER) -and -not (Select-String -Path "$SERVER\version.txt" -SimpleMatch $WILDFLY_VERSION -Quiet -ErrorAction SilentlyContinue)) {
    $alt = "$TOOLS\archiv\server-alt-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Write-Output "Tool-Server auf WildFly $WILDFLY_VERSION umstellen, alter Server nach $alt"
    Move-Item $SERVER $alt
    Get-ChildItem "$TOOLS\deployments\*.war" -ErrorAction SilentlyContinue | ForEach-Object {
      Remove-Item "$($_.FullName).deployed", "$($_.FullName).failed", "$($_.FullName).undeployed" -ErrorAction SilentlyContinue
      New-Item -ItemType File -Force "$($_.FullName).dodeploy" | Out-Null
    }
  }
  if (-not (Test-Path $SERVER)) {
    if (-not (Test-Path $WILDFLY_ARCHIV)) {
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $WILDFLY_ARCHIV) | Out-Null
      Write-Output "Lade WildFly $WILDFLY_VERSION ..."
      Invoke-WebRequest -Uri $WILDFLY_URL -OutFile $WILDFLY_ARCHIV -UseBasicParsing
    }
    Write-Output "Entpacke WildFly nach $SERVER"
    $tmp = Join-Path $TOOLS (".wildfly-" + [guid]::NewGuid().ToString('N').Substring(0, 4))
    Expand-Archive -Path $WILDFLY_ARCHIV -DestinationPath $tmp -Force
    Move-Item "$tmp\wildfly-$WILDFLY_VERSION" $SERVER
    Remove-Item $tmp -Recurse -Force
  }

  # 3. Konfiguration des Tool-Servers: Pakete aus tools\deployments
  $SXML = "$SERVER\standalone\configuration\tool-standalone.xml"
  if (-not (Test-Path $SXML)) {
    $inhalt = Get-Content "$SERVER\standalone\configuration\standalone.xml" -Raw
    $inhalt = $inhalt -replace '<deployment-scanner path="deployments" relative-to="jboss\.server\.base\.dir"',
                               '<deployment-scanner path="${kieselstein.tools.deployments}"'
    if ($inhalt -notmatch 'kieselstein\.tools\.deployments') { throw "Deployment-Scanner liess sich nicht umstellen." }
    Set-Content -Path $SXML -Value $inhalt -Encoding UTF8
  }

  # 4. Kieselstein-Schnittstellen als Modul (nicht ins Tool: das ejb-jar enthaelt auch die Beans).
  #    xml-apis und stax-api bleiben draussen, sonst passen die Typen der Fassaden nicht mehr.
  $AUSGENOMMEN = '^(wildfly|jboss|javax|jakarta|jaxb|undertow|xnio|netty|kieselstein-client|xml-apis-[0-9]|stax-api)'
  $MOD = "$SERVER\modules\kieselstein\client\main"
  if (Test-Path $MOD) { Remove-Item $MOD -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $MOD | Out-Null
  $wurzeln = New-Object System.Text.StringBuilder
  foreach ($jar in Get-ChildItem "$ClientLib\*.jar") {
    if ($jar.Name -match $AUSGENOMMEN) { continue }
    Copy-Item $jar.FullName $MOD
    [void]$wurzeln.Append('        <resource-root path="' + $jar.Name + '"/>' + "`n")
  }
  # 4b. Eigene Schriften wie in Kieselstein, sonst fehlen sie in PDFs aus Kieselstein-Belegen
  foreach ($jar in Get-ChildItem "$KS\dist\wildfly-*\modules\fonts\main\*.jar" -ErrorAction SilentlyContinue) {
    Copy-Item $jar.FullName $MOD
    [void]$wurzeln.Append('        <resource-root path="' + $jar.Name + '"/>' + "`n")
    Write-Output "Schriften aus Kieselstein uebernommen: $($jar.Name)"
  }
  $vorlage = Get-Content "$HIER\module.xml" -Raw
  Set-Content -Path "$MOD\module.xml" -Value ($vorlage -replace '@WURZELN@', $wurzeln.ToString().TrimEnd("`n")) -Encoding UTF8
  Set-Content -Path "$TOOLS\config\kieselstein-version" -Value $KS_VERSION -Encoding ASCII

  # 5. Einstellungen dieses Tool-Servers - anlegen, und nur Angegebenes aendern
  if (-not (Test-Path $CONF)) {
    @(
      '# Tool-Server - Einstellungen dieser Installation',
      '# Stufe: entwicklung, test oder produktion',
      'STUFE=test',
      '# Wo Kieselstein laeuft (remote+http, wie der Client)',
      'KIESELSTEIN_SERVER=localhost:8080',
      '# Versatz zu den WildFly-Standardports: 200 -> http 8280, Verwaltung 10190',
      'PORT_VERSATZ=200',
      '# Java (leer: dasselbe wie das laufende Kieselstein - ab 2.1 Java 25)',
      'TOOL_JDK=',
      '# Toolbox der naechsten Stufe (Test -> Produktion), leer in der Produktion',
      'NAECHSTE_STUFE_URL='
    ) | Set-Content -Path $CONF -Encoding UTF8
  }
  # fruehere Fassungen hiessen PRODUKTION_URL
  Set-Content -Path $CONF -Value ((Get-Content $CONF) -replace '^PRODUKTION_URL=', 'NAECHSTE_STUFE_URL=') -Encoding UTF8

  function Setzen([string]$schluessel, [string]$wert) {
    $zeilen = Get-Content $CONF
    if ($zeilen -match "^$schluessel=") {
      $zeilen = $zeilen -replace "^$schluessel=.*", "$schluessel=$wert"
    } else {
      $zeilen += "$schluessel=$wert"
    }
    Set-Content -Path $CONF -Value $zeilen -Encoding UTF8
  }
  if ($Stufe) { Setzen 'STUFE' $Stufe }
  if ($KieselsteinServer) { Setzen 'KIESELSTEIN_SERVER' $KieselsteinServer }
  if ($PortVersatz) { Setzen 'PORT_VERSATZ' $PortVersatz }
  if ($NaechsteStufe) { Setzen 'NAECHSTE_STUFE_URL' $NaechsteStufe }
  if ($Stufe -eq 'produktion') { Setzen 'NAECHSTE_STUFE_URL' '' }

  # 6. Freigabe-Schluessel der Kette: uebernehmen, sonst einmal erzeugen
  $schluesselZiel = "$TOOLS\config\freigabe.schluessel"
  if ($SchluesselDatei) {
    $wert = ((Get-Content $SchluesselDatei -Raw) -replace '\s', '')
    [System.IO.File]::WriteAllText($schluesselZiel, $wert)
  } elseif (-not (Test-Path $schluesselZiel)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    [System.IO.File]::WriteAllText($schluesselZiel, (($bytes | ForEach-Object { $_.ToString('x2') }) -join ''))
  }

  # 7. Skripte
  foreach ($s in 'start.ps1', 'stopp.ps1', 'status.ps1', 'dienst.ps1') {
    if (Test-Path "$HIER\$s") { Copy-Item "$HIER\$s" "$TOOLS\$s" -Force }
  }

  # 8. Toolbox: einsetzen, wenn sie fehlt oder dieses Paket eine andere hat
  $ZIEL = "$TOOLS\deployments\toolbox.war"
  $gleich = (Test-Path $ZIEL) -and -not (Compare-Object (Get-FileHash $TOOLBOX_WAR).Hash (Get-FileHash $ZIEL).Hash)
  if (-not $gleich) {
    if (Test-Path $ZIEL) {
      $alt = if (Test-Path "$TOOLS\config\basiskit-version") { (Get-Content "$TOOLS\config\basiskit-version" -Raw).Trim() } else { 'alt' }
      Copy-Item $ZIEL "$TOOLS\archiv\toolbox-$alt-$(Get-Date -Format 'yyyyMMdd-HHmmss').war"
      Remove-Item "$ZIEL.deployed", "$ZIEL.failed" -ErrorAction SilentlyContinue
    }
    Copy-Item $TOOLBOX_WAR "$TOOLS\deployments\.toolbox.war.neu" -Force
    Move-Item "$TOOLS\deployments\.toolbox.war.neu" $ZIEL -Force
    New-Item -ItemType File -Force -Path "$ZIEL.dodeploy" | Out-Null
    Write-Output "Toolbox eingesetzt."
  }
  Set-Content -Path "$TOOLS\config\basiskit-version" -Value $BASISKIT_VERSION -Encoding ASCII

  $stufeJetzt = ((Get-Content $CONF) | Where-Object { $_ -match '^STUFE=' }) -replace '^STUFE=', ''
  Write-Output "OK basiskit=$BASISKIT_VERSION kieselstein=$KS_VERSION stufe=$stufeJetzt ordner=$TOOLS"
}
finally {
  if ($aufraeumen -and (Test-Path $aufraeumen)) { Remove-Item $aufraeumen -Recurse -Force -ErrorAction SilentlyContinue }
}
