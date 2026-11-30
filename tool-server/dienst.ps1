<#
  Tool-Server als Aufgabe beim Rechnerstart eintragen oder entfernen (Windows).
    .\dienst.ps1 einrichten [-Benutzer "DOMAENE\name"]   beim Start mitstarten
    .\dienst.ps1 entfernen
    .\dienst.ps1 stand
  Braucht eine PowerShell als Administrator. Bewusst eine geplante Aufgabe und kein
  Windows-Dienst: WildFly braucht dafuer keinen Dienstwrapper, und die Aufgabe laesst
  sich ohne zusaetzliche Software wieder entfernen.
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)][ValidateSet('einrichten', 'entfernen', 'stand')][string]$Was = 'stand',
  [string]$Benutzer = 'SYSTEM'
)
$ErrorActionPreference = 'Stop'
$TOOLS = Split-Path -Parent $MyInvocation.MyCommand.Path
$NAME = 'Kieselstein-Tool-Server'

switch ($Was) {
  'einrichten' {
    $aktion = New-ScheduledTaskAction -Execute 'powershell.exe' `
      -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$TOOLS\start.ps1`""
    $ausloeser = New-ScheduledTaskTrigger -AtStartup
    $einstellungen = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
      -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $NAME -Action $aktion -Trigger $ausloeser -Settings $einstellungen `
      -User $Benutzer -RunLevel Highest -Force | Out-Null
    Write-Output "eingerichtet=$NAME"
  }
  'entfernen' {
    Unregister-ScheduledTask -TaskName $NAME -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output "entfernt=$NAME"
  }
  'stand' {
    $t = Get-ScheduledTask -TaskName $NAME -ErrorAction SilentlyContinue
    if ($t) { Write-Output "aufgabe=$($t.State)" } else { Write-Output 'aufgabe=fehlt' }
  }
}
