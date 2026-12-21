#!/bin/zsh
# 맥 수집을 launchd에 등록한다. 에이전트·사람이 작업하는 이 폴더가 아니라 전용 작업 트리에서 돌게 한다.
#   1) ~/work/used-car-compare-collect에 origin/main 작업 트리(detached)를 만든다(이미 있으면 그대로).
#      .env는 이 폴더 것을 심볼릭 링크로 건다(복사·커밋하지 않음). collect-mac.sh는 그 작업 트리에서 매번 origin/main으로 옮겨 돈다.
#   2) scripts/collect-mac.plist의 __REPO__·__LOG__를 작업 트리 경로와 $HOME 아래 로그 폴더로 채워 ~/Library/LaunchAgents에 넣고 등록한다.
# --worktree-only: 1)만 한다(등록 없이 작업 트리에서 collect-mac.sh를 시험할 때).
# 지금 한 번 돌리기: launchctl kickstart gui/$(id -u)/local.used-car-compare.collect
# 해제:             launchctl bootout gui/$(id -u)/local.used-car-compare.collect   (작업 트리 지우기: git worktree remove ~/work/used-car-compare-collect)
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
repo="${0:A:h:h}"
wt="$HOME/work/used-car-compare-collect"
if [[ ! -e "$wt" ]]; then
  git -C "$repo" fetch -q origin main
  git -C "$repo" worktree add -q --detach "$wt" origin/main
  touch "$wt/.collect-worktree"  # collect-mac.sh가 origin/main으로 옮겨도 되는 곳이라는 표시(git이 무시하는 파일)
  (cd "$wt" && npm ci --no-audit --no-fund)
fi
[[ -e "$wt/.env" ]] || ln -s "$repo/.env" "$wt/.env"
echo "작업 트리: $wt"
[[ "${1:-}" == "--worktree-only" ]] && exit 0

label=local.used-car-compare.collect
dst="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/used-car-compare"
mkdir -p "$log" "${dst:h}"
sed -e "s|__REPO__|$wt|g" -e "s|__LOG__|$log|g" "$repo/scripts/collect-mac.plist" > "$dst"
plutil -lint -s "$dst"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$dst"
echo "등록함: $dst"
