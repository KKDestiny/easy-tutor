# EasyTutor 冒烟测试(Windows PowerShell)
# 用法: powershell -ExecutionPolicy Bypass -File .\scripts\smoke.ps1 -Base http://localhost:8080 -ParentPassword 你的密码
# 可加 -Base http://192.168.1.10:8080 测试局域网访问

param([string]$Base = 'http://localhost:8080', [string]$ParentPassword = '8888')

$ErrorActionPreference = 'Stop'
$ok = 0; $fail = 0

function Check($name, [scriptblock]$fn) {
  try {
    & $fn
    Write-Host ("  ✓ " + $name) -ForegroundColor Green
    $script:ok++
  } catch {
    Write-Host ("  ✗ " + $name + " — " + $_.Exception.Message) -ForegroundColor Red
    $script:fail++
  }
}

Write-Host "目标:$Base"
Check '健康检查' {
  $h = Invoke-RestMethod "$Base/api/health"
  if (-not $h.ok) { throw 'ok=false' }
}
Check '初始化状态' {
  $s = Invoke-RestMethod "$Base/api/setup/status"
  if ($null -eq $s.needsSetup) { throw 'no needsSetup' }
}
Check '管理员登录' {
  $p = Invoke-RestMethod "$Base/api/auth/parent" -Method Post -ContentType 'application/json' -Body (ConvertTo-Json @{ password = $ParentPassword } -Compress)
  if (-not $p.token) { throw 'no token' }
  $script:parentToken = $p.token
}
Check '学习者列表' {
  $list = Invoke-RestMethod "$Base/api/learners" -Headers @{ Authorization = "Bearer $script:parentToken" }
  if ($list.Count -lt 1) { throw 'empty' }
  $script:learnerId = $list[0].id
}
Check '今日任务' {
  $t = Invoke-RestMethod "$Base/api/learners/$script:learnerId/today" -Headers @{ Authorization = "Bearer $script:parentToken" }
  if (-not $t.learner) { throw 'no learner' }
}
Check '备课目录' {
  $l = Invoke-RestMethod "$Base/api/learners/$script:learnerId/prep" -Headers @{ Authorization = "Bearer $script:parentToken" }
  if ($null -eq $l) { throw 'empty' }
}
Check '周期报告' {
  $r = Invoke-RestMethod "$Base/api/learners/$script:learnerId/report?period=week" -Headers @{ Authorization = "Bearer $script:parentToken" }
  if (-not $r.metrics) { throw 'no metrics' }
}
Check 'AI用量总览' {
  $u = Invoke-RestMethod "$Base/api/parent/usage/overview" -Headers @{ Authorization = "Bearer $script:parentToken" }
  if ($null -eq $u.total) { throw 'no total' }
}

Write-Host ""
Write-Host ("通过 {0} 项,失败 {1} 项" -f $ok, $fail)
if ($fail -gt 0) { exit 1 }
