#!/bin/zsh
# 맥에서 하루 두 번(launchd, scripts/install-collect-mac.sh로 등록) 도는 수집. 빌드·배포는 하지 않는다.
#   data 브랜치 덤프로 로컬 MySQL을 되살림 → 최근 공매 수집·진행 중 공매 예측 → save-db.sh로 data 브랜치에 저장
#   → GitHub Actions daily(빌드·배포만)를 실행시킨다.
# GitHub 러너에서는 apis.data.go.kr 연결이 시간 초과돼 수집만 맥으로 옮겼다(docs/adr/0010). 직접 실행해도 된다.
# Docker는 이 작업 동안만 켜고, 원래 꺼져 있었으면 끝나고 끈다. 인증키는 .env, 로그는 ~/Library/Logs/used-car-compare/.
# launchd는 에이전트 작업 폴더가 아니라 전용 작업 트리(install-collect-mac.sh가 만듦, .collect-worktree 표시 파일)에서 돈다.
# 거기서는 시작할 때 origin/main으로 옮겨 그 코드로 돈다. 표시 파일이 없으면(직접 실행) 지금 체크아웃된 코드 그대로.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h:h}"
export COMPOSE_PROJECT_NAME=used-car-compare  # 작업 트리 폴더 이름과 상관없이 같은 MySQL 컨테이너·볼륨·포트를 쓴다
logdir="$HOME/Library/Logs/used-car-compare"
log="$logdir/collect-$(date +%Y%m%d).log"
mkdir -p "$logdir"
if [[ -e .collect-worktree && -z "${COLLECT_UPDATED:-}" ]]; then
  {
    old=$(git rev-parse HEAD:package-lock.json)
    git fetch -q origin main
    git checkout -q --detach "${COLLECT_REF:-origin/main}"  # COLLECT_REF는 main에 올리기 전 시험용
    [[ -d node_modules && "$(git rev-parse HEAD:package-lock.json)" == "$old" ]] || npm ci --no-audit --no-fund
  } >> "$log" 2>&1
  COLLECT_UPDATED=1 exec "$0" "$@"  # 바뀐 스크립트로 다시 시작
fi
exec > >(tee -a "$log") 2>&1
echo "=== $(date '+%F %T') 시작 ($(git branch --show-current) $(git rev-parse --short HEAD))"

docker_was_up=0; docker info >/dev/null 2>&1 && docker_was_up=1
db_was_up=0
cleanup() {
  local code=$?
  (( db_was_up )) || docker compose down || true
  (( docker_was_up )) || docker desktop stop || true
  echo "=== $(date '+%F %T') 끝 (종료 코드 $code)"
}
trap cleanup EXIT

if (( ! docker_was_up )); then
  docker desktop start >/dev/null 2>&1 || open -a Docker
  for _ in {1..60}; do docker info >/dev/null 2>&1 && break; sleep 3; done
fi
[[ -n "$(docker compose ps -q --status running mysql 2>/dev/null)" ]] && db_was_up=1
# 이미 떠 있으면 그대로 쓴다(다른 폴더에서 띄운 같은 컨테이너를 up이 다시 만들지 않게)
(( db_was_up )) || docker compose up -d
for _ in {1..60}; do docker compose exec -T mysql sh -c 'mysqladmin ping -uroot -p"$MYSQL_ROOT_PASSWORD" --silent' 2>/dev/null && break; sleep 2; done

# 진실의 원본은 data 브랜치: 로컬 DB를 그 덤프로 덮는다(덤프에 DROP TABLE이 들어 있음)
git fetch -q origin +data:refs/remotes/origin/data
git show origin/data:usedcar.sql.gz | gunzip | docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" usedcar' 2>/dev/null
echo "되살림: bids $(git show origin/data:bids_count.txt)행"

# 며칠 못 돌아도 메워지도록 최근 2~3개월을 다시 받는다(upsert라 중복 없음)
npm run -s ingest -- "$(date -v-2m +%Y-%m)"
npm run -s ingest:stats -- "$(date -v-3m +%Y-%m)"
npm run -s snapshot
npm run -s shadow || echo "그림자 예측 실패: 이번에 처음 본 회차는 도전자 비교에서 빠지고 나머지는 그대로 진행"
npm run -s details || echo "상세(공고 글) 수집 실패: 나머지는 그대로 저장·배포하고 다음 실행이 이어서 받음"
scripts/save-db.sh  # bids 행이 줄었으면 여기서 멈춘다

gh workflow run daily.yml --ref main
echo "Actions daily(빌드·배포) 실행 요청함"
