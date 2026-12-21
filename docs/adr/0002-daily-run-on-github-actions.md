# 0002. 매일 실행을 GitHub Actions에서, DB는 data 브랜치 덤프로

- 상태: 일부 대체됨 → [0010](0010-collect-on-mac.md) (수집은 2026-12-21부터 맥에서. 덤프를 `data` 브랜치에 두는 방식, 행 수가 줄면 저장을 멈추는 장치, Actions의 빌드·배포는 그대로)
- 날짜: 2026-12-17 ([897b37d](https://github.com/nopgae/used-car-compare/commit/897b37d)). 그 뒤 고친 것: [7c6a08b](https://github.com/nopgae/used-car-compare/commit/7c6a08b)(2026-12-19), [99c6acf](https://github.com/nopgae/used-car-compare/commit/99c6acf)(2026-12-19)

## 맥락

- 사이트는 처음부터 DB 서버 없이 정적 사이트(GitHub Pages)로 냈습니다([2f6ecfd](https://github.com/nopgae/used-car-compare/commit/2f6ecfd), 2026-11-16).
  - 무료로 쓸 수 있는 클라우드 MySQL 후보가 신규 생성을 받지 않았습니다.
  - 그래서 로컬 MySQL에 쌓고, 빌드 때 JSON으로 내보내는 방식을 택했습니다.
- 매일 수집은 맥의 launchd가 `scripts/daily.sh`를 부르는 방식으로 만들었습니다. 하지만 맥이 자고 있으면 수집이 멈추고, launchd 작업은 등록되지 않은 채였습니다.
- 그래서 2026-12-17에 사이트 데이터가 11월 13일에서 멈춰 있었습니다.

## 결정

- 매일 실행을 GitHub Actions([.github/workflows/daily.yml](../../.github/workflows/daily.yml))로 옮겼습니다.
- 실행마다 하는 일:
  1. `data` 브랜치의 DB 덤프를 임시 MySQL 컨테이너로 되살립니다.
  2. 최근 2개월을 수집합니다.
  3. 덤프를 다시 `data` 브랜치에 저장합니다([scripts/save-db.sh](../../scripts/save-db.sh), 이력 없이 강제 push).
- 덤프할 때 `bids` 행 수가 이전 덤프(`bids_count.txt`)보다 줄었으면 저장을 멈춥니다. upsert만 하므로 줄었다면 무언가 망가진 것입니다([0001](0001-mysql-direct-sql.md)).
- 2026-12-19 수정([7c6a08b](https://github.com/nopgae/used-car-compare/commit/7c6a08b)): 저장을 빌드 뒤가 아니라 수집 직후로 옮겼습니다. 빌드가 실패해도 그 실행의 수집분과 처음 본 예측이 남게 하려는 것입니다.
- 2026-12-19 수정([99c6acf](https://github.com/nopgae/used-car-compare/commit/99c6acf)): 예약 시각을 정각에서 17분으로 옮겼습니다. GitHub 예약 실행이 정각에 몰려 늦거나 빠졌기 때문입니다.
- 인증키는 저장소 Secrets에만 둡니다.

## 검토한 대안

- **맥 launchd 그대로:** 맥이 깨어 있어야 하고 등록도 사용자가 따로 해야 해서 버렸습니다.
- **집에 상시 켜 둔 PC:** Actions를 먼저 시도하기로 하고 미뤘습니다.
- **Actions 해외 러너가 국내 공공 API에 닿는지:** 걱정이 있어서, 옮기기 전에 수동 시험 워크플로로 API 3개를 한 번씩 불러 확인한 뒤 지웠습니다([506ec2c](https://github.com/nopgae/used-car-compare/commit/506ec2c)).

## 결과

- 맥이 꺼져 있어도 하루 두 번 수집·배포됩니다.
- 진실의 원본은 `data` 브랜치 덤프입니다. 로컬 작업은 README의 복원 명령으로 그 덤프를 받아 시작합니다.
- 검증 숫자 재계산(`evaluate`)도 수동 실행 선택지로 CI에서 돌릴 수 있게 했습니다([3290dc2](https://github.com/nopgae/used-car-compare/commit/3290dc2)). 첫 재계산에서는 `generatedAt` 말고 숫자가 로컬과 같았습니다([d0144d7](https://github.com/nopgae/used-car-compare/commit/d0144d7)).
- 대가:
  - GitHub 예약 실행은 몇 시간 늦거나 빠질 수 있습니다(README '한계').
  - 실행이 겹치면 옛 실행이 새 배포를 덮는 일이 생겼습니다([0006](0006-skip-stale-deploy.md)).
  - 공공 API가 잠깐 안 될 때의 처리가 따로 필요해졌습니다([0005](0005-deploy-on-collection-failure.md)).
  - 공개 저장소의 예약 워크플로는 60일 동안 저장소 활동이 없으면 GitHub이 끌 수 있습니다.

## 어떻게 정했나

- 정적 사이트 배포와 매일 실행을 Actions로 옮기는 것은 사용자 결정입니다.
- 덤프를 `data` 브랜치에 두는 방식, 행 수가 줄면 저장을 멈추는 장치, 저장 시점 변경은 Claude Code와 대화하며 정했습니다.
