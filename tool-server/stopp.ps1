<#
  Tool-Server anhalten (Windows) - ueber die Verwaltungsschnittstelle, nur von dieser Maschine.
  Gegenstueck zu stopp.sh.
#>
$ErrorActionPreference = 'Stop'
$TOOLS = Split-Path -Parent $MyInvocation.MyCommand.Path
$conf = @{}
foreach ($z in Get-Content "$TOOLS\config\tool-server.conf" -ErrorAction SilentlyContinue) {
  if ($z -match '^\s*#' -or $z -notmatch '=') { continue }
  $k, $v = $z -split '=', 2; $conf[$k.Trim()] = $v.Trim()
}
function Laeuft {
  $null -ne (Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*-Dkieselstein.tools.server=$TOOLS *" -or $_.CommandLine -like "*-Dkieselstein.tools.dir=$TOOLS *" } |
    Select-Object -First 1)
}
if (-not (Laeuft)) { Write-Output 'laeuft nicht'; exit 0 }

$JDK = $conf['TOOL_JDK']
if (-not $JDK) {
  $JDK = (Get-ChildItem "$TOOLS\..\dist\jdk*", "$TOOLS\..\jdk*" -Directory -ErrorAction SilentlyContinue |
          Select-Object -First 1 -ExpandProperty FullName)
}
if ($JDK) { $env:JAVA_HOME = $JDK }

$versatz = if ($conf['PORT_VERSATZ']) { [int]$conf['PORT_VERSATZ'] } else { 200 }
& "$TOOLS\server\bin\jboss-cli.bat" --connect --controller="localhost:$(9990 + $versatz)" --command=":shutdown" | Out-Null

for ($i = 0; $i -lt 30; $i++) {
  if (-not (Laeuft)) { Write-Output 'angehalten'; exit 0 }
  Start-Sleep -Seconds 1
}
Write-Error 'haelt nicht an'
exit 1
