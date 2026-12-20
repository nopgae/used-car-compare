#!/bin/sh
# 이 실행이 빌드한 커밋이 지금 원격 main 끝과 같은지 본다. 다르면 이유를 찍고 1로 끝난다(daily.yml이 그때 배포만 건너뜀).
# 큐에 묶여 늦게 끝난 옛 실행이 먼저 끝난 새 실행의 배포를 옛 빌드로 덮는 일을 막는다(12/20: 0e9baee 실행이 c781623 배포를 덮음).
#   scripts/is-latest-main.sh <이 실행의 커밋> [원격, 기본 origin]
set -eu
built=$1
remote=${2:-origin}
head=$(git ls-remote "$remote" refs/heads/main | cut -f1)
[ -n "$head" ] || { echo "원격 main을 읽지 못함($remote): 배포를 건너뜀"; exit 1; }
[ "$head" = "$built" ] && exit 0
echo "이 실행은 $(echo "$built" | cut -c1-7)를 빌드했는데 main은 이미 $(echo "$head" | cut -c1-7)라 배포를 건너뜀(수집·DB 저장 단계는 그대로). 뒤 실행이 새 코드로 배포한다."
exit 1
