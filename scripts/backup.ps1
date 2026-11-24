# EasyTutor 每周备份脚本(Windows PowerShell)
# 用法:先修改 $BackupRoot,再用计划任务调用(见 docs/DEPLOY-Windows.md 7.2)

$ErrorActionPreference = 'Stop'

function Get-LogDate { Get-Date -Format 'yyyyMMdd-HHmm' }

$ProjectDir = 'C:\easy-tutor'
$BackupRoot = 'D:\backup\easy-tutor'
$Stamp      = Get-LogDate

Set-Location $ProjectDir
$logDir = Join-Path $ProjectDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir ("backup-{0}.log" -f $Stamp)

function Write-Log($msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Write-Host $line
  Add-Content -Path $log -Value $line
}

Write-Log "停止容器以便安全复制 SQLite"
docker compose stop | Out-Null

$target = Join-Path $BackupRoot ('data-' + $Stamp)
Write-Log "复制数据到 $target"
robocopy (Join-Path $ProjectDir 'data') $target /MIR /R:2 /W:5 /NFL /NDL /NJH /NJS | Out-Null
$code = $LASTEXITCODE
# robocopy: 0-7 都算成功
if ($code -ge 8) { Write-Log "robocopy 失败,退出码 $code"; docker compose start | Out-Null; exit 1 }

Write-Log "启动容器"
docker compose start | Out-Null
Start-Sleep -Seconds 3
try {
  $health = Invoke-RestMethod 'http://localhost:8080/api/health' -TimeoutSec 10
  Write-Log ("健康检查: ok={0}" -f $health.ok)
} catch {
  Write-Log "健康检查失败:$_"
}

# 只保留最近 8 份
$old = Get-ChildItem $BackupRoot -Directory | Sort-Object Name -Descending | Select-Object -Skip 8
foreach ($d in $old) {
  Write-Log "清理旧备份 $($d.FullName)"
  Remove-Item $d.FullName -Recurse -Force
}

Write-Log "完成"
