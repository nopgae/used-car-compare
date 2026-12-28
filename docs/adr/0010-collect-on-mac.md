# 0010. 수집은 맥에서, GitHub Actions는 빌드·배포만

- 상태: 대체됨 → [0016](0016-collect-on-actions-again.md) (맥 자동 실행은 등록된 적이 없어 2026-12-22 이후 수집이 멈춰 있었음. 아래는 당시 결정 그대로. [0002](0002-daily-run-on-github-actions.md)의 수집 부분을 대체)
- 날짜: 2026-12-21

## 맥락

- [0002](0002-daily-run-on-github-actions.md)에서는 수집부터 배포까지 GitHub Actions가 하루 두 번 했습니다.
- 2026-12-20 밤부터 러너에서 공공데이터포털(`apis.data.go.kr`)에 연결이 되지 않아 수집이 네 번 연속 실패했습니다. 네 번 모두 수동 실행이었습니다.

  | 실행 | 시각(UTC) | 오류 |
  |---|---|---|
  | 50651355038 | 2026-12-20 16:37 | `실패(4번 시도): fetch failed` |
  | 50652542892 | 2026-12-20 16:48 | `실패(4번 시도): fetch failed` |
  | 50655572013 | 2026-12-20 17:16 | `fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error (attempted address: apis.data.go.kr:443, timeout: 10000ms))` |
  | 50718906207 | 2026-12-21 03:07 | 위와 같음 |

  - 앞의 두 실행에는 원인 코드가 없습니다. 원인 코드를 남기는 수정([ad1a6c8](https://github.com/nopgae/used-car-compare/commit/ad1a6c8)) 전이기 때문입니다.
  - 재시도(5·20·60초 뒤)까지 네 번 모두 연결 단계에서 10초 제한에 걸렸습니다.
- 마지막으로 성공한 실행은 50579531682(2026-12-20 04:12 UTC)였고, 그때 `bids`는 79,415행이었습니다.
- 같은 시기에 맥에서는 같은 주소에 연결하는 데 0.05~0.34초가 걸렸습니다(`curl -w %{time_connect}` 3번). 같은 범위를 맥에서 수집하면 정상이었습니다.
- 러너는 진행 중 차량 사진(`www.onbid.co.kr`)도 받지 못했습니다. 50655572013에서는 `fetch failed`, 50718906207에서는 HTTP 200인데 이미지 대신 HTML이 왔습니다.

## 결정

- 수집은 맥이 합니다([scripts/collect-mac.sh](../../scripts/collect-mac.sh)). launchd가 09:17과 21:17에 부르고, 그 시각에 맥이 자고 있었으면 깨어난 뒤 한 번 돕니다.
  1. `data` 브랜치 덤프로 로컬 MySQL을 되살립니다. 진실의 원본은 그대로 `data` 브랜치입니다.
  2. 최근 2개월을 수집하고 진행 중 공매를 예측합니다(`ingest`·`ingest:stats`·`snapshot`).
  3. [scripts/save-db.sh](../../scripts/save-db.sh)로 덤프를 `data` 브랜치에 올립니다. `bids` 행이 줄면 멈추는 장치는 그대로입니다.
  4. `gh workflow run daily.yml`로 Actions에 빌드·배포를 맡깁니다.
- Docker는 이 작업 동안만 켭니다. 원래 꺼져 있었으면 끝난 뒤 `docker compose down`과 Docker Desktop 종료까지 합니다.
- 등록은 [scripts/install-collect-mac.sh](../../scripts/install-collect-mac.sh)가 합니다. plist 틀([scripts/collect-mac.plist](../../scripts/collect-mac.plist))의 경로를 그 맥의 저장소 경로와 `$HOME`으로 채웁니다. 인증키는 로컬 `.env`에만 두고, 로그는 저장소 밖 `~/Library/Logs/used-car-compare/`에 남깁니다.
- Actions [daily.yml](../../.github/workflows/daily.yml)은 빌드·배포만 합니다. 덤프를 되살리고, `export`·`photos`·`next build`를 거쳐 배포합니다.
  - 예약 실행은 지웠습니다. 맥이 실행시킵니다.
  - 러너에서 수집하는 단계는 수동 실행 입력 `collect`(기본 꺼짐)를 켰을 때만 돕니다.
  - 뒤처진 실행의 배포 건너뛰기([0006](0006-skip-stale-deploy.md))와 `concurrency`는 그대로 뒀습니다.

## 검토한 대안

- **Actions에서 재시도를 늘리거나 연결 제한을 늘리기:** 네 번 모두 연결 단계에서 막혔고 몇 시간 간격으로도 같았습니다. 기다린다고 풀리는 문제로 보이지 않았습니다.
- **예전 `scripts/daily.sh`처럼 맥이 빌드·배포까지:** 빌드와 배포는 러너에서 잘 됩니다. 맥이 맡는 일을 수집과 덤프 저장으로 줄이면 맥에 필요한 것이 Docker, Node, `gh` 로그인뿐입니다. 그래서 예전 스크립트를 수집만 하도록 고쳐 썼습니다.
- **집에 상시 켜 둔 PC:** [0002](0002-daily-run-on-github-actions.md)에서 미룬 안입니다. 지금 있는 맥으로 바로 할 수 있어 이번에도 고르지 않았습니다.

## 결과

- 2026-12-21 13:50(KST)에 스크립트를 직접 한 번 돌렸습니다.
  - 43초 걸렸습니다. 수집 이력(`ingest_runs`)에 남은 API 호출은 입찰 결과 7번(2,744건 저장), 성능점검 통계 4번, 진행 중 공매 1번입니다.
  - `data` 브랜치에 새 덤프가 올라갔고, 스크립트가 Actions 실행 50730929067을 시작시켰습니다.
  - 그 실행은 원격 main에 이 변경이 올라가기 전이라 옛 워크플로로 돌았습니다. 러너 수집이 같은 연결 시간 초과로 실패했고, 맥이 올린 덤프로 빌드·배포까지 한 뒤 실패로 끝났습니다.
  - 배포된 사이트 `/live` 수집 이력에 맥 수집(2026-12-21 13:50)이 보였습니다.
- 대가:
  - 맥이 꺼져 있거나 오래 자면 수집도 갱신도 멈춥니다. 그동안 사이트는 마지막 덤프 기준으로 남습니다.
  - 처음에는 스크립트가 그때 체크아웃된 브랜치의 코드로 돌았습니다. 에이전트가 다른 브랜치에서 작업 중이면 그 코드로 수집하게 됩니다. 그래서 등록 스크립트가 수집 전용 작업 트리(`git worktree`, detached)를 만들고, 거기서는 시작할 때 origin/main으로 옮겨 돌게 했습니다. docker compose 프로젝트 이름을 고정해 어느 폴더에서 돌든 같은 MySQL 컨테이너와 볼륨을 씁니다.
  - 로컬 MySQL은 실행마다 `data` 브랜치 덤프로 덮입니다. 로컬에서만 바꾼 DB 내용이 있으면 사라집니다.
  - 러너가 온비드 사진을 받지 못하는 문제는 아직 남아 있습니다. 새 물건은 사진 없이 카드가 나올 수 있습니다.
  - 공개 저장소의 예약 워크플로가 60일 뒤 꺼지는 문제([0002](0002-daily-run-on-github-actions.md))는 예약을 지워 없어졌습니다.

## 어떻게 정했나

- 수집을 맥으로 옮기는 것은 사용자 결정입니다(2026-12-21).
- 맥은 수집과 덤프 저장만 하고 Actions는 빌드·배포만 하도록 나눈 것, 예약 실행을 지우고 맥이 실행시키게 한 것, Docker를 켜고 끄는 방식은 Claude Code와 대화하며 정했습니다.
