#!/usr/bin/env bash
# EasyTutor 冒烟测试(macOS / Linux)
# 用法: ./scripts/smoke.sh [base_url] [管理员密码]
set -euo pipefail
B="${1:-http://localhost:8080}"
PW="${2:-8888}"
ok=0; fail=0

check() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "  ✓ $name"; ok=$((ok+1));
  else echo "  ✗ $name"; fail=$((fail+1)); fi
}

echo "目标:$B"
check "健康检查" curl -sf "$B/api/health"
check "初始化状态" curl -sf "$B/api/setup/status"

PT=$(curl -sf -X POST "$B/api/auth/parent" -H 'Content-Type: application/json' \
  -d "$(python3 -c 'import json,sys;print(json.dumps({"password":sys.argv[1]}))' "$PW")" \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
check "管理员登录" test -n "$PT"

LID=$(curl -sf "$B/api/learners" -H "Authorization: Bearer $PT" \
  | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d[0]["id"] if d else "")')
check "学习者列表" test -n "$LID"
check "班级列表" curl -sf "$B/api/learner-groups" -H "Authorization: Bearer $PT"

check "今日任务" curl -sf "$B/api/learners/$LID/today" -H "Authorization: Bearer $PT"
check "AI应用列表" curl -sf "$B/api/ai-apps" -H "Authorization: Bearer $PT"
check "备课目录" curl -sf "$B/api/learners/$LID/prep" -H "Authorization: Bearer $PT"
check "周期报告" curl -sf "$B/api/learners/$LID/report?period=week" -H "Authorization: Bearer $PT"
check "AI用量总览" curl -sf "$B/api/parent/usage/overview" -H "Authorization: Bearer $PT"
check "按应用用量" curl -sf "$B/api/parent/usage/apps" -H "Authorization: Bearer $PT"
check "推荐书单" curl -sf "$B/api/recommended" -H "Authorization: Bearer $PT"
check "课本库矩阵" curl -sf "$B/api/library?edition=%E4%BA%BA%E6%95%99%E7%89%88" -H "Authorization: Bearer $PT"

echo
echo "通过 $ok 项,失败 $fail 项"
[ "$fail" -eq 0 ]
