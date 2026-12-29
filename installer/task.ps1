# Registers the background task (no window, starts with Windows). ASCII only.
param([ValidateSet('check','kill','install','remove')][string]$Action, [string]$Node, [string]$App, [switch]$Lan)
$ErrorActionPreference = 'Stop'
$name = 'Happy-Newyear'
$port = 3511

function Get-PortOwner {
  $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" }
}
function Test-Ours($p) { $p.Name -eq 'node.exe' -and $p.CommandLine -match '(server[\\/]index\.js|installer[\\/]service\.js)' }

try {
  if ($Action -eq 'check') {
    $p = Get-PortOwner
    if (-not $p) { exit 0 }
    if (Test-Ours $p) { exit 1 } else { exit 2 }
  }
  if ($Action -eq 'kill') {
    $p = Get-PortOwner
    if ($p -and (Test-Ours $p)) { Stop-Process -Id $p.ProcessId -Force; Start-Sleep 1 }
    exit 0
  }
  if ($Action -eq 'remove') {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $name
      Unregister-ScheduledTask -TaskName $name -Confirm:$false
      Start-Sleep 1
    }
    Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    exit 0
  }

  # Settings hold database secrets: only SYSTEM, Administrators and the service account may read them.
  $data = Join-Path $env:ProgramData $name
  New-Item -ItemType Directory -Force $data | Out-Null
  & icacls.exe $data /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
  if ($LASTEXITCODE) { throw 'icacls failed' }

  $e = { param($s) [Security.SecurityElement]::Escape($s) }
  # The one-minute trigger restarts the program if it ever stops; IgnoreNew keeps a single copy.
  $xml = @"
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    <BootTrigger><Enabled>true</Enabled></BootTrigger>
    <TimeTrigger><Repetition><Interval>PT1M</Interval></Repetition><StartBoundary>2020-01-01T00:00:00</StartBoundary><Enabled>true</Enabled></TimeTrigger>
  </Triggers>
  <Principals><Principal id="A"><UserId>S-1-5-19</UserId><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="A"><Exec><Command>$(& $e $Node)</Command><Arguments>installer\service.js</Arguments><WorkingDirectory>$(& $e $App)</WorkingDirectory></Exec></Actions>
</Task>
"@
  Register-ScheduledTask -TaskName $name -Xml $xml -Force | Out-Null
  Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  if ($Lan) {
    New-NetFirewallRule -Name $name -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $port -Program $Node -RemoteAddress LocalSubnet | Out-Null
  }
  Start-ScheduledTask -TaskName $name
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep 1
    $p = Get-PortOwner
    if ($p -and (Test-Ours $p)) { exit 0 }
  }
  exit 3
} catch {
  Write-Output $_
  exit 9
}
