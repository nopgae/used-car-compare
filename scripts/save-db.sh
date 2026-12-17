#!/bin/zsh
# MySQL 전체를 덤프해 data 브랜치에 이력 없이 강제 push한다. GitHub Actions 매일 실행이 다음 실행 때 이 덤프로 DB를 되살린다.
# 로컬: docker compose의 mysql 컨테이너, CI: MYSQL_CONTAINER=<컨테이너 id>. 푸시 주소는 DEPLOY_REMOTE(없으면 origin).
set -euo pipefail
root="${0:A:h:h}"
cd "$root"
remote=${DEPLOY_REMOTE:-$(git remote get-url origin)}
if [[ -n "${MYSQL_CONTAINER:-}" ]]; then ex=(docker exec -i "$MYSQL_CONTAINER"); else ex=(docker compose exec -T mysql); fi
sql() { "${ex[@]}" sh -c "mysql -N -uroot -p\"\$MYSQL_ROOT_PASSWORD\" usedcar -e \"$1\"" 2>/dev/null; }

count=$(sql "SELECT COUNT(*) FROM bids")
# 망가진 DB로 덮어쓰지 않게: 이전 덤프보다 bids 행이 줄었으면 멈춘다(upsert만 하므로 줄 일이 없다)
if git fetch -q "$remote" data 2>/dev/null; then
  prev=$(git show FETCH_HEAD:bids_count.txt 2>/dev/null || echo 0)
  (( count >= prev )) || { echo "bids가 ${prev} → ${count}행으로 줄어 저장을 멈춥니다"; exit 1; }
fi

tmp=$(mktemp -d)
"${ex[@]}" sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --no-tablespaces --skip-dump-date usedcar' 2>/dev/null | gzip -n > "$tmp/usedcar.sql.gz"
echo "$count" > "$tmp/bids_count.txt"
cd "$tmp"
git init -q -b data
git add -A
git -c user.name="$(git -C "$root" config user.name)" -c user.email="$(git -C "$root" config user.email)" \
  commit -q -m "DB dump $(date '+%F %T'), bids ${count}"
git push -q -f "$remote" data
cd - >/dev/null
rm -rf "$tmp"
echo "DB 저장 완료: data 브랜치 (bids ${count}행)"
