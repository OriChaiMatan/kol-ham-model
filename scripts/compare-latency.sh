#!/usr/bin/env bash
# Runs the golden set once per model setup, back to back, so the timings are comparable.
# Every run calls the real API and costs money. Usage: bash scripts/compare-latency.sh [setup ...]
# Setups: opus | haiku-route | haiku-route-sonnet-reply | haiku-all
set -uo pipefail
cd "$(dirname "$0")/.."
setups=("${@:-opus haiku-route haiku-route-sonnet-reply haiku-all}")
for s in ${setups[@]}; do
  case "$s" in
    opus) envs=() ;;
    haiku-route) envs=(KOLHAM_ROUTE_MODEL=claude-haiku-5-5 KOLHAM_ROUTE_THINKING=off) ;;
    haiku-route-sonnet-reply) envs=(KOLHAM_ROUTE_MODEL=claude-haiku-5-5 KOLHAM_ROUTE_THINKING=off KOLHAM_REPLY_MODEL=claude-sonnet-5-5 KOLHAM_REPLY_THINKING=off) ;;
    haiku-all) envs=(KOLHAM_MODEL=claude-haiku-5-5 KOLHAM_THINKING=off) ;;
    *) echo "unknown setup: $s"; continue ;;
  esac
  echo "=================== $s ==================="
  env ${envs[@]+"${envs[@]}"} npx tsx src/cli/evaluate.ts 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "✗|checks passed|wait per turn|reply:"
done
