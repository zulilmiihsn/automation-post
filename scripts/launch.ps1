param(
  [switch]$Tray,
  [switch]$Stop,
  [switch]$InstallShortcut,
  [switch]$NoOpen,
  [int]$Port = 3000
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ($Port -lt 1 -or $Port -gt 65535) {
  throw "Port harus antara 1 dan 65535."
}

$script:Port = $Port
$script:RepoRoot = Split-Path -Parent $PSScriptRoot
$script:DataDir = Join-Path $script:RepoRoot "data"
$script:PidFile = Join-Path $script:DataDir "server.pid"
$script:StdoutLog = Join-Path $script:DataDir "server.log"
$script:StderrLog = Join-Path $script:DataDir "server.err.log"
$script:BaseUrl = "http://127.0.0.1:$Port"
$script:HealthUrl = "$($script:BaseUrl)/api/health"
$script:NotifyIcon = $null

function Get-ChromePath {
  $candidates = New-Object System.Collections.Generic.List[string]
  $candidates.Add("C:\Program Files\Google\Chrome\Application\chrome.exe")
  $candidates.Add("C:\Program Files (x86)\Google\Chrome\Application\chrome.exe")
  if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
    $candidates.Add((Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe"))
  }

  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }
  return $null
}

function Test-ServerReady {
  try {
    $response = Invoke-WebRequest -Uri $script:HealthUrl -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    return ($response.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Start-AppServer {
  if (Test-ServerReady) {
    return $true
  }

  if (-not (Test-Path -LiteralPath $script:DataDir)) {
    New-Item -ItemType Directory -Path $script:DataDir -Force | Out-Null
  }

  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    throw "Node.js tidak ditemukan di PATH. Instal Node.js terlebih dahulu."
  }

  $env:PORT = "$($script:Port)"
  $proc = Start-Process `
    -FilePath $nodeCmd.Source `
    -ArgumentList @("--max-old-space-size=256", "src/web/server.js") `
    -WorkingDirectory $script:RepoRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $script:StdoutLog `
    -RedirectStandardError $script:StderrLog `
    -PassThru

  Set-Content -LiteralPath $script:PidFile -Value $proc.Id -Encoding Ascii

  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    if (Test-ServerReady) {
      return $true
    }
    if ($proc.HasExited) {
      break
    }
    Start-Sleep -Milliseconds 500
  }

  return (Test-ServerReady)
}

function Stop-AppServer {
  $stoppedPids = New-Object System.Collections.Generic.HashSet[int]

  if (Test-Path -LiteralPath $script:PidFile) {
    try {
      $rawPid = (Get-Content -LiteralPath $script:PidFile -Raw -ErrorAction Stop).Trim()
      $parsedPid = 0
      if ([int]::TryParse($rawPid, [ref]$parsedPid) -and $parsedPid -gt 0 -and $parsedPid -ne $PID) {
        $proc = Get-Process -Id $parsedPid -ErrorAction SilentlyContinue
        if ($proc) {
          Stop-Process -Id $parsedPid -Force -ErrorAction SilentlyContinue
          [void]$stoppedPids.Add($parsedPid)
        }
      }
    } catch {
      # Best-effort PID stop; fallback to port listener check below.
    }
  }

  try {
    $connections = Get-NetTCPConnection -LocalPort $script:Port -State Listen -ErrorAction SilentlyContinue
    if ($connections) {
      $ownerPids = $connections | Select-Object -ExpandProperty OwningProcess -Unique
      foreach ($ownerPid in $ownerPids) {
        if ($ownerPid -gt 0 -and $ownerPid -ne $PID -and -not $stoppedPids.Contains($ownerPid)) {
          Stop-Process -Id $ownerPid -Force -ErrorAction SilentlyContinue
          [void]$stoppedPids.Add($ownerPid)
        }
      }
    }
  } catch {
    # Get-NetTCPConnection may be unavailable in restricted environments.
  }

  if (Test-Path -LiteralPath $script:PidFile) {
    Remove-Item -LiteralPath $script:PidFile -Force -ErrorAction SilentlyContinue
  }
}

function Open-AppWindow {
  $chromePath = Get-ChromePath
  if ($chromePath) {
    Start-Process -FilePath $chromePath -ArgumentList @("--app=$($script:BaseUrl)")
  } else {
    Start-Process $script:BaseUrl
  }
}

function Open-ServerLog {
  if (-not (Test-Path -LiteralPath $script:DataDir)) {
    New-Item -ItemType Directory -Path $script:DataDir -Force | Out-Null
  }
  if (-not (Test-Path -LiteralPath $script:StdoutLog)) {
    Set-Content -LiteralPath $script:StdoutLog -Value "" -Encoding UTF8
  }
  Start-Process -FilePath "notepad.exe" -ArgumentList @($script:StdoutLog)
}

function Install-DesktopShortcut {
  $desktopDir = [Environment]::GetFolderPath("Desktop")
  $shortcutPath = Join-Path $desktopDir "Automation Post.lnk"
  $vbsPath = Join-Path $script:RepoRoot "Launch-AutomationPost.vbs"
  $wscriptPath = Join-Path $env:SystemRoot "System32\wscript.exe"

  if (-not (Test-Path -LiteralPath $vbsPath)) {
    throw "Launcher tidak ditemukan: $vbsPath"
  }

  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $wscriptPath
  $shortcut.Arguments = '"' + $vbsPath + '"'
  $shortcut.WorkingDirectory = $script:RepoRoot
  $shortcut.Description = "Automation Post Local Workstation"

  $chromePath = Get-ChromePath
  if ($chromePath) {
    $shortcut.IconLocation = "$chromePath,0"
  } else {
    $shortcut.IconLocation = (Join-Path $env:SystemRoot "System32\shell32.dll") + ",14"
  }

  $shortcut.Save()
  Write-Output "Shortcut berhasil dibuat: $shortcutPath"
}

function Start-TrayMode {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  $ready = Start-AppServer
  if ($ready -and -not $NoOpen) {
    Open-AppWindow
  }

  $menu = New-Object System.Windows.Forms.ContextMenuStrip

  $openItem = $menu.Items.Add("Buka Automation Post")
  $openItem.Add_Click({
    if (-not (Test-ServerReady)) {
      [void](Start-AppServer)
    }
    Open-AppWindow
  })

  $restartItem = $menu.Items.Add("Restart Server")
  $restartItem.Add_Click({
    Stop-AppServer
    Start-Sleep -Milliseconds 500
    $ok = Start-AppServer
    if ($script:NotifyIcon) {
      $msg = if ($ok) { "Server aktif di $($script:BaseUrl)." } else { "Server gagal dimulai. Cek data/server.err.log." }
      $script:NotifyIcon.ShowBalloonTip(3000, "Automation Post", $msg, [System.Windows.Forms.ToolTipIcon]::Info)
    }
  })

  $logItem = $menu.Items.Add("Buka Log")
  $logItem.Add_Click({
    Open-ServerLog
  })

  [void]$menu.Items.Add("-")

  $exitItem = $menu.Items.Add("Keluar & Matikan Server")
  $exitItem.Add_Click({
    if ($script:NotifyIcon) {
      $script:NotifyIcon.Visible = $false
    }
    Stop-AppServer
    [System.Windows.Forms.Application]::Exit()
  })

  $notifyIcon = New-Object System.Windows.Forms.NotifyIcon
  $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
  $notifyIcon.Text = "Automation Post (127.0.0.1:$($script:Port))"
  $notifyIcon.ContextMenuStrip = $menu
  $notifyIcon.Visible = $true
  $notifyIcon.Add_DoubleClick({
    if (-not (Test-ServerReady)) {
      [void](Start-AppServer)
    }
    Open-AppWindow
  })
  $script:NotifyIcon = $notifyIcon

  if (-not $ready) {
    $notifyIcon.ShowBalloonTip(
      4000,
      "Automation Post",
      "Server belum siap. Klik Buka Log untuk memeriksa error.",
      [System.Windows.Forms.ToolTipIcon]::Warning
    )
  }

  try {
    $appContext = New-Object System.Windows.Forms.ApplicationContext
    [System.Windows.Forms.Application]::Run($appContext)
  } finally {
    if ($script:NotifyIcon) {
      $script:NotifyIcon.Visible = $false
      $script:NotifyIcon.Dispose()
      $script:NotifyIcon = $null
    }
    $menu.Dispose()
    Stop-AppServer
  }
}

if ($Stop) {
  Stop-AppServer
  exit 0
}

if ($InstallShortcut) {
  Install-DesktopShortcut
  exit 0
}

if ($Tray) {
  Start-TrayMode
  exit 0
}

$started = Start-AppServer
if (-not $started) {
  Write-Error "Server gagal merespon di $($script:HealthUrl). Periksa $($script:StderrLog)."
  exit 1
}

if (-not $NoOpen) {
  Open-AppWindow
}
