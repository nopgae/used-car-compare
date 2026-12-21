#!/bin/zsh
# scripts/collect-mac.plist의 __REPO__·__LOG__를 이 저장소 경로와 $HOME 아래 로그 폴더로 채워 ~/Library/LaunchAgents에 넣고 등록한다.
# 지금 한 번 돌리기: launchctl kickstart gui/$(id -u)/local.used-car-compare.collect
# 해제:             launchctl bootout gui/$(id -u)/local.used-car-compare.collect
set -euo pipefail
repo="${0:A:h:h}"
label=local.used-car-compare.collect
dst="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/used-car-compare"
mkdir -p "$log" "${dst:h}"
sed -e "s|__REPO__|$repo|g" -e "s|__LOG__|$log|g" "$repo/scripts/collect-mac.plist" > "$dst"
plutil -lint -s "$dst"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$dst"
echo "등록함: $dst"
