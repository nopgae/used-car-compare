# 공공기관 중고차 공매 시세

**관공서가 온비드 공매로 내놓은 중고차, 얼마를 써내면 낙찰될까?** 지난 낙찰 약 4만 7천 건으로 예상 낙찰가와 범위를 계산해 주는 웹앱입니다. 같은 데이터와 계산을 Claude 같은 AI가 직접 부를 수 있게 **MCP 서버와 Skill**로도 내놓았습니다.

![시세 추정 화면: 2016년식 쏘나타 12만 km의 예상 공매 낙찰가와 80% 범위, 비슷한 낙찰 사례](docs/img/estimate.jpg)

- **왜 필요한가**: 공매 낙찰가는 시중 중고차 값과 달라서 일반 시세로는 입찰가를 정하기 어렵습니다. 그래서 공매 낙찰 기록만으로 추정합니다.
- **얼마나 맞나**: 과거 데이터로만 학습해 최근 6개월 낙찰을 맞혀 보니 오차 중앙값 24.3%, 최저입찰가를 알면 20.4%였습니다. 틀리는 정도와 한계도 화면에 같이 적습니다.
- **바로 보기**: [지금 입찰 중인 차와 예상 낙찰가](https://nopgae.github.io/used-car-compare/live/) · [내 조건으로 추정](https://nopgae.github.io/used-car-compare/estimate/?group=%EC%8F%98%EB%82%98%ED%83%80&year=2016&km=120000) · [AI가 도구를 쓴 기록](https://nopgae.github.io/used-car-compare/agent/)

코드와 문서는 Claude Code와 함께 작성했습니다(커밋의 `Co-Authored-By`).

## 데모

- **에이전트 실행 기록** https://nopgae.github.io/used-car-compare/agent/ : MCP 도구를 붙인 Claude에게 실제로 물어본 기록 3개(질문 → 도구 호출과 인자 → 결과 요약 → 답). 저장한 기록을 보여 줄 뿐, 페이지에서 AI를 부르지 않습니다.
- **문서 검색** https://nopgae.github.io/used-car-compare/docs-search/ : 방법·검증·한계를 저장소 문서에서 찾아 근거 문장을 원문 그대로 보여 줌(BM25, 브라우저에서 계산, 모델 없음)
- **웹앱** https://nopgae.github.io/used-car-compare/ : 진행 중 공매와 예상 낙찰가(`/live`), 시세 추정(`/estimate`), 몇 회차에 팔리나(`/timing`)

## 구조

```
공공데이터포털 API (온비드 차량 공매 결과·진행 중 공매, 교통안전공단 통계)
   │  맥(launchd)이 하루 두 번 수집 → 덤프를 data 브랜치에 → GitHub Actions가 빌드·배포 (아래 '매일 실행 구조')
   ▼
MySQL 8.4 (덤프는 data 브랜치)
   ├─▶ 모델·검증  scripts/evaluate·cluster·timing-ci → data/*.json
   │              계열별 낙찰가 회귀 + walk-forward 검증, 회차별 낙찰(경쟁 위험) + 부트스트랩, k-평균 묶기
   ├─▶ 웹         scripts/export → Next.js 정적 사이트 → GitHub Pages
   └─▶ 에이전트   mcp/server.ts            MCP 도구 7개: 데이터 4개(사이트 JSON과 data/*.json만 읽음, DB·키 없음)
                                           + 문서 검색 2개(search_docs·verify_quote, 절 단위 BM25, 모델 없음)
                                           + 온톨로지 조회 1개(query_ontology: 물건·회차·계열·재산 유형·묶음, 새 계산 없음)
                  skills/onbid-auction/    도구를 부르는 순서와 숫자를 말하는 규칙(Agent Skill)
                  eval/                    에이전트 평가 10문항(claude -p), 문서 검색 평가 22문항(모델 없음)
   문서 검색      lib/docsearch.ts → 빌드 때 docs-index.json → /docs-search(브라우저에서 검색, LLM 없음)
```

## 숫자

| 무엇 | 값 | 출처 |
|---|---|---|
| 수집한 공매 결과 | 79,277건(그중 낙찰가가 있는 낙찰 47,047건), 2018-01-02 ~ 2026-12-16 개찰 | 2026-12-17 수집 기준 DB |
| 테스트 | Vitest 103개 | `npm test` |
| 낙찰가 추정 오차 중앙값: 2026-06-16~12-16 낙찰 1,724건을 그 전 데이터로만 학습해 맞힘 | 24.3% (기존 연식 ±2년 평균 방식 48.2%), 80% 범위 적중 80.8% | `data/metrics.json` |
| 같은 기간 최저입찰가가 있는 1,476건, 그 회차 최저입찰가를 하한으로 | 20.4% | `data/metrics.json` |
| 1회차에 낙찰되는 비율(물건 44,239개) | 83.6% (95% 구간 83.3~84.0%) | `data/timing-ci.json` |
| 문서 검색(질문 22개, 정답 절 라벨) | hit@1 11/22, hit@3 17/22 (조사 떼기 전 hit@1 11/22, hit@3 14/22) | [docs/SEARCH-EVAL.md](docs/SEARCH-EVAL.md) |
| 에이전트 평가(질문 10개, 한 번씩) | 통과 10/10 (맞는 도구 10/10, 핵심 숫자 12/12). 도구를 고친 뒤 다시 돌림: 통과 10/10, 도구 호출 20번 → 14번(q07 7번 → 1번) | [docs/EVAL.md](docs/EVAL.md), `data/agent-eval/`, `data/agent-eval-v2/` |

방법과 한계를 쉬운 말로 정리한 문서: [docs/METHODS.md](docs/METHODS.md) · MCP 도구를 이렇게 나눈 이유: [docs/MCP.md](docs/MCP.md) · 데이터를 객체·관계로 본 온톨로지: [docs/ONTOLOGY.md](docs/ONTOLOGY.md)

무엇을 왜 그렇게 정했는지(설계 결정 기록, ADR): [docs/adr/](docs/adr/README.md)

## 한계

- 공매 낙찰가는 관공서에서 쓰다 처분한 차(낙찰의 약 86%), 압류차 등의 거래가입니다. 일반 중고차 소매 시세와 다르고, 법원 경매는 포함하지 않습니다.
- 추정은 연식·주행거리·거래 시점만 봅니다. 차 상태·사고 이력·옵션 정보가 없어 오차 중앙값이 20%대입니다.
- 낙찰 30건 미만인 모델 계열(수입차 대부분)은 추정 모델이 없습니다.
- 사이트는 하루 두 번 갱신됩니다. 수집을 맥에서 하므로 맥이 꺼져 있거나 자는 동안에는 갱신이 멈춥니다(깨어나면 한 번 돎).
- 비슷한 차 묶음은 실루엣 점수가 낮아(0.24) 경계가 흐립니다. 참고용입니다.
- 에이전트 평가는 질문 10개를 한 번씩 돌린 작은 것이고, 채점은 정답 숫자가 답에 있는지만 봅니다.

## 실행

```bash
npm install && npm test         # DB·인증키 없이 됨
node mcp/server.ts              # MCP 서버(stdio). 연결 방법은 아래 'Claude Code / Claude Desktop에 연결'
node eval/grade.ts              # 저장된 에이전트 평가 다시 채점(다시 묻기는 node eval/run.ts, Claude Code 로그인 필요)
node eval/docs-eval.ts          # 문서 검색 평가 hit@1·hit@3(모델 없음)
```

수집부터 전부 로컬에서 돌리려면(Docker·공공데이터포털 인증키 필요):

```bash
cp .env.example .env            # DATA_GO_KR_KEY(공공데이터포털 인증키)와 MySQL 비밀번호 입력
docker compose up -d            # MySQL 8.4 (127.0.0.1:3307), db/schema.sql 자동 적용
npm install
npm test                        # 저장소의 검증 숫자 그대로 테스트(evaluate 전에)
npm run ingest                  # 2018-01부터 전체 수집(API 약 220회)
#   또는 전체 수집 대신 매일 실행이 올린 덤프로 되살리기(인증키 없이 됨):
#   git fetch origin data && git show FETCH_HEAD:usedcar.sql.gz | gunzip | docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" usedcar'
npm run ingest:stats
npm run snapshot
npm run details                 # 처음 보는 차의 공고 글(실행당 최대 300대)
npm run evaluate                # walk-forward 검증 → data/metrics.json
npm run cluster                 # 비슷한 차 묶기 → data/clusters.json
npm run timing-ci               # /timing 95% 구간 → data/timing-ci.json
npm run export
npx next dev                    # http://localhost:3000/used-car-compare/
npx next build && scripts/deploy.sh   # 정적 빌드 후 GitHub Pages(gh-pages 브랜치) 배포
```

`evaluate`·`cluster`·`timing-ci`는 지금 DB로 숫자를 다시 계산하므로, 저장소에 적힌 때보다 데이터가 늘었으면 `docs/numbers.test.ts`가 README·METHODS의 숫자와 다르다며 실패합니다. 문서를 새 숫자에 맞추거나, 저장소 숫자로 돌아가려면 `git checkout data/`를 하세요.

매일 수집은 맥의 launchd가 `scripts/collect-mac.sh`로 하고(등록은 `scripts/install-collect-mac.sh`: 수집 전용 작업 트리 `~/work/used-car-compare-collect`를 만들어 거기서 매번 origin/main 코드로 돌게 함. 로그는 `~/Library/Logs/used-car-compare/`), 빌드·배포는 그 스크립트가 실행시키는 GitHub Actions(`daily.yml`)가 합니다([ADR 0010](docs/adr/0010-collect-on-mac.md)). 공공데이터포털 인증키는 맥의 `.env`에 둡니다(Actions에서 `collect`를 켜고 수동 실행할 때 쓰는 저장소 Secrets `DATA_GO_KR_KEY`도 남아 있음). 화면·문서의 검증 숫자(`data/metrics.json`, `data/clusters.json`, `/timing` 95% 구간의 `data/timing-ci.json`)는 매일 바뀌지 않고, Actions 탭에서 daily를 수동 실행하며 `evaluate`를 켰을 때만 최신 데이터로 다시 계산해 커밋합니다(README·docs의 숫자는 그때 손으로 맞추고, `docs/numbers.test.ts`가 metrics.json과 다른 숫자를 찾아 테스트를 실패시킵니다). 로컬에서 최신 DB로 작업하려면 `git fetch origin data && git show FETCH_HEAD:usedcar.sql.gz | gunzip | docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" usedcar'`로 되살리세요. `collect-mac.sh`는 실행마다 로컬 DB를 이 덤프로 덮으니, 로컬에서만 바꾼 DB 내용은 그 전에 따로 두세요.

## 화면

| 경로 | 내용 |
|---|---|
| `/` | 낙찰 검색: 제조사·모델·차종·연식·주행거리·낙찰가 필터, 정렬 |
| `/compare` | 최대 3대 비교 + 같은 모델 계열·연식 ±1년 낙찰가 중앙값 대비 |
| `/estimate` | 모델 계열·연식·주행거리로 예상 낙찰가와 80% 범위, 비슷한 최근 사례, 기간별 검증표, 비슷한 차 묶음(k-평균) |
| `/timing` | 낙찰까지 걸린 회차·기간(누적 낙찰 비율), 유찰 뒤 최저입찰가 인하율, 시세 대비 최저입찰가와 낙찰 속도 |
| `/live` | 진행 중 공매와 예상 낙찰가, 공고에 적힌 차 상태·주의 조건(원문), 감정평가서 링크, 예측 성적표(마감 전 예측 vs 실제), 수집 이력 |
| `/trends` | 월별 낙찰 건수, 감정가 대비 낙찰가율, 전국 중고차 성능점검 건수 |
| `/docs-search` | 저장소 문서 검색: 절 단위 BM25, 근거 문장 원문 인용(빌드 때 만든 색인을 브라우저가 검색) |
| `/agent` | MCP 도구를 붙인 Claude의 실제 실행 기록 3개(질문 → 도구 호출 → 결과 요약 → 답)와 평가 점수 |

## 매일 실행 구조

```
맥 launchd (scripts/collect-mac.sh, 매일 09:17·21:17. 맥이 자고 있었으면 깨어난 뒤 한 번)
  Docker를 켜고 data 브랜치의 DB 덤프 → 로컬 MySQL 8.4로 되살림
    ├─ ingest.ts        온비드 차량 입찰결과 → MySQL bids (최근 2개월 upsert)
    ├─ ingest-stats.ts  교통안전공단 성능점검 통계 → monthly_stats
    ├─ snapshot.ts      진행 중 차량 공매 → listings, 처음 본 물건에 예상 낙찰가 기록(이후 덮어쓰지 않음)
    ├─ details.ts       처음 보는 차의 공고 글(차량 물건상세 API) → car_details. 이름·연락처는 저장 전에 가림. 실패해도 나머지는 계속
    ├─ save-db.sh       DB 덤프를 data 브랜치에 저장(bids 행이 줄면 멈춤)
    └─ gh workflow run  아래 Actions 실행. 원래 꺼져 있었으면 Docker를 끔
GitHub Actions (.github/workflows/daily.yml, 맥이 실행시킴. 예약 실행 없음)
  data 브랜치의 DB 덤프 → 임시 MySQL 8.4로 되살림
    ├─ export.ts        MySQL → public/data/*.json (진행 중 공매는 가장 최근 수집의 목록에 있던 회차만)
    ├─ photos.ts        진행 중 차량 사진 원본을 받아 640px로 줄임(Actions 캐시, 실행당 최대 150장)
    ├─ next build       정적 사이트(output: export)
    └─ deploy.sh        gh-pages 브랜치로 push → GitHub Pages (원격 main이 이 실행의 커밋보다 앞서 있으면 건너뜀)
  모든 수집 작업은 ingest_runs에 호출 수·저장 건수·오류를 남긴다. API 호출은 실패하면 5·20·60초 뒤 다시 한다.
  수집은 2026-12-20까지 Actions 러너에서 했지만 러너 → apis.data.go.kr 연결이 시간 초과돼 맥으로 옮겼다(docs/adr/0010).
  수동 실행에서 collect를 켜면 러너에서 수집도 시도한다. 그때 수집이 실패하면 지난 DB로 빌드·배포하되 DB는 저장하지 않고 실행을 실패로 끝낸다.
  큐에 묶였던 옛 실행이 늦게 끝나 새 실행의 배포를 옛 빌드로 덮지 않게, 배포 직전에 원격 main이 이 실행의 커밋과 같은지 보고(scripts/is-latest-main.sh) 다르면 배포만 건너뛰고 요약에 이유를 남긴다. 사이트는 다음 실행이 새 코드로 배포한다.
```

- 언어·프레임워크: TypeScript, Next.js 16(정적 export), React 19
- DB: MySQL 8.4 (Docker), 드라이버 `mysql2`, SQL 직접 작성
- 에이전트 도구: MCP 서버 `mcp/server.ts`(공식 TypeScript SDK, stdio, 도구 7개)와 Agent Skill `skills/onbid-auction/SKILL.md` — 아래 'Claude Code / Claude Desktop에 연결'
- 테스트: Vitest 103개 (`npm test`, main에 올릴 때마다 `.github/workflows/test.yml`이 돌림)
- 차트: 라이브러리 없이 SVG

## 낙찰가 추정과 검증

모델 계열마다 `log(낙찰가) = a + b·차령 + c·log(주행거리) + d·거래시점`을 최소제곱으로 맞춥니다(학습 30건 이상인 계열만, 외부 라이브러리 없음). 구급·소방·순찰차 같은 특수 개조 차량, 여러 대 묶음, 폐차 조건 매각은 학습과 예측에서 뺍니다.

**검증** (`npm run evaluate` → `data/metrics.json`): 최근 2년을 6개월 창 4개로 나누고, 창마다 그 이전 데이터로만 학습해 그 창의 낙찰가를 맞힘(walk-forward 백테스트)

| 맞힌 기간 | 건수 | 이 추정 오차 중앙값 | 같은 모델 계열·연식 ±2년 평균 | 80% 범위 적중 |
|---|---|---|---|---|
| 2024-12-16 ~ 2025-06-16 | 1,030 | 26.6% | 33.8% | 76.5% |
| 2025-06-16 ~ 2025-12-16 | 1,160 | 25.1% | 35.8% | 80.9% |
| 2025-12-16 ~ 2026-06-16 | 949 | 26.5% | 33.9% | 75.8% |
| 2026-06-16 ~ 2026-12-16 | 1,724 | 24.3% | 48.2% | 80.8% |

가장 최근 창 기준 ±20% 안 42.2%(기준 23.7%), 평균 절대오차 173만원(265만원).

**최저입찰가 하한**: 낙찰가는 그 회차 최저입찰가보다 낮을 수 없다(낙찰 24,021건 중 0건). 예측이 최저입찰가보다 낮으면 최저입찰가로 올리는 규칙만 더해, 그 회차와 첫 회차 최저입찰가가 모두 있는 건으로 비교했다(최근 창 1,476건).

| 방법 | 최근 창 오차 중앙값 | 평균 절대오차 | 80% 범위 적중 | 네 창 오차 중앙값 |
|---|---|---|---|---|
| 하한 없음 | 24.1% | 165만원 | 80.8% | 26.1 / 24.6 / 25.7 / 24.1% |
| 그 회차 최저입찰가 하한 (채택) | 20.4% | 133만원 | 80.8% | 21.6 / 20.6 / 20.0 / 20.4% |
| 첫 회차 최저입찰가 하한 (시점도 첫 회차 개찰일) | 21.9% | 146만원 | 69.6% | 23.1 / 21.6 / 22.5 / 21.9% |
| 최저입찰가를 설명변수로 넣은 식 + 하한 | 24.2% | 124만원 | 72.1% | 18.4 / 16.6 / 19.4 / 24.2% |

- `/live`는 회차마다 따로 예측하고 같은 회차 낙찰가로 채점한다. 회차별 최저입찰가는 공고 때 미리 정해져 있으므로 채택한 '그 회차 하한'과 정보 시점이 같다.
- 첫 공고 시점에 최종 낙찰가를 맞히려면 첫 회차 최저입찰가밖에 모른다. 유찰 뒤 최저입찰가가 내려가 낙찰가가 첫 회차 최저입찰가보다 낮은 경우가 23,759건 중 1,678건(7.1%) 있어서, 오차가 1~2.5%p 늘고 범위 적중이 69~76%로 떨어진다. 시점 변수도 낙찰일 대신 첫 회차 개찰일로 두었는데, 낙찰일을 썼을 때와 오차 중앙값 차이는 0.1%p 이하였다.
- 설명변수로 넣은 식은 기간에 따라 크게 흔들려 쓰지 않는다.

차 상태·옵션·사고 이력은 추정에 반영하지 못합니다(지난 낙찰에는 그 글이 없음. `/live`에는 공고 글을 그대로 보여 주고, 나중에 효과를 시험할 수 있게 쌓고 있음). 실전 성적은 `/live`의 예측 성적표에 매일 쌓입니다.

## 낙찰까지 걸리는 회차와 기간 (`/timing`)

원본의 회차 번호(`round_no`)는 기관마다 매기는 방식이 달라(통산 회차 등) 쓰지 않고, 같은 물건관리번호의 공매를 개찰일 순서로 이어 붙여 실제로 열린 회차(낙찰·유찰)를 다시 센다(`lib/timing.ts`). 낙찰 뒤 미리 잡혀 있던 회차는 '취소'로 남아서 회차로 세지 않는다. 아직 진행 중인 물건(마지막 회차가 수집 끝 60일 안)은 '그 회차까지는 안 팔렸다'로 넣고(중도 절단), 안 팔린 채 공매가 끝난 물건(수의계약 단계로 넘어감·더 공고되지 않음)은 낙찰과 경쟁하는 결말로 세어 누적 낙찰 비율을 계산한다(경쟁 위험 누적 발생률, Aalen-Johansen). 끝난 물건까지 절단으로 두는 카플란-마이어로는 10회차까지 99.6%가 나와 부풀었다.

`data/timing-ci.json` 기준(`npm run timing-ci`, 개찰 2026-12-18까지, 첫 회차가 2018-04-01 이후인 물건 44,239개, 진행 중 200개, 수의계약 단계에서 끝 315개, 더 공고되지 않음 1,966개, 괄호는 물건 단위 부트스트랩 500회 95% 구간):
- 1회차 낙찰 83.6%(83.3~84.0%), 3회차까지 91.5%(91.2~91.8%), 10회차까지 94.7%(94.5~94.9%)(카플란-마이어로는 3회차 93.3%·10회차 99.6%). 파산자산(209개)은 1회차 39.2%(32.1~45.9%), 3회차까지 78.7%(72.9~84.2%)로 느리다.
- (2026-12-18 빌드 값) 유찰 뒤 다음 회차 최저입찰가는 중앙값 10% 내려가고, 36%는 같은 값으로 다시 나온다.
- (2026-12-18 빌드 값) 첫 회차 최저입찰가 ÷ 추정 시세(그해 1월 1일 전 데이터로만 학습한 모델, 일반 차량 17,655개)별 1회차 낙찰 비율: 0.6배 미만 95%, 0.6~0.9배 88%, 0.9~1.2배 75%, 1.2배 이상 54%.

**첫 회차 낙찰 예측** (`npm run evaluate` → `data/metrics.json`의 `firstRoundSale`): 공고 시점 정보(배율, 차령, 주행거리, 재산유형)로 로지스틱 회귀(라이브러리 없이 뉴턴법)를 만들고, 가격 추정과 같은 6개월 창 4개로 검증. 창은 첫 회차 개찰일로 나눈다.

| 맞힌 기간 | 물건 수 | 실제 1회차 낙찰 | 전체 낙찰률 AUC / 브라이어 | 배율 구간표 | 로지스틱 회귀 |
|---|---|---|---|---|---|
| 2024-12-16 ~ 2025-06-16 | 788 | 89% | 0.50 / 0.099 | 0.81 / 0.084 | 0.82 / 0.083 |
| 2025-06-16 ~ 2025-12-16 | 901 | 83% | 0.50 / 0.140 | 0.81 / 0.107 | 0.82 / 0.106 |
| 2025-12-16 ~ 2026-06-16 | 802 | 82% | 0.50 / 0.152 | 0.83 / 0.112 | 0.81 / 0.114 |
| 2026-06-16 ~ 2026-12-16 | 1,426 | 78% | 0.50 / 0.179 | 0.77 / 0.150 | 0.77 / 0.152 |

- 4개 창 합산 AUC는 로지스틱 0.79, 배율 구간표 0.77. 브라이어는 0.120과 0.119로 거의 같다 → 배율 하나가 정보 대부분을 담는다.
- 최근 학습 계수로는 배율이 2배가 되면 1회차 낙찰 오즈가 0.27배가 된다.
- 보정표(합산): 예측 50~70% 구간은 실제 52%, 70~80% 구간은 실제 70%로 예측이 높다. 80% 이상 구간은 예측과 실제가 2%p 안에서 맞는다. 1회차 낙찰률이 89% → 78%로 내려가는 추세를 과거 데이터가 못 따라가는 것으로 보인다.
- 한계: 진행 중과 끝남을 마지막 회차 날짜로만 나눈다. '더 공고되지 않음'에는 다른 물건관리번호로 다시 공고된 경우가 섞여 있다. 같은 차가 다른 물건관리번호로 다시 나오면 다른 물건으로 센다.

## 비슷한 차 묶기 (`/estimate` 아래쪽)

공고 시점에 아는 특징(차령, log 주행거리, log 추정 시세는 표준화, 차종은 0/1)으로 k-평균 군집을 만들고(`lib/cluster.ts`, `npm run cluster` → `data/clusters.json`), 묶음 수 k는 표본 2,000대의 실루엣 점수로 골랐다. 대상은 2019년 이후 첫 회차, 추정 시세를 낼 수 있는 일반 차량 17,655대.

- 실루엣 점수: k=2 0.241, k=3 0.242, k=4 0.205, … k=8 0.209 → k=3(k=2와 사실상 같음). 0.24는 낮은 값이라 또렷한 덩어리가 없다.
- 세 묶음은 주로 가격·주행거리로 갈리고(중앙값 502만원·16.2만km / 214만원·11.4만km / 607만원·5.4만km) 묶음마다 여러 차종이 섞인다. 첫 회차 낙찰 84~86%, 낙찰가÷추정 시세 1.01~1.02배로 결과 차이도 작다.
- 그래서 묶음은 요약으로만 보여 주고, 실제 비교는 같은 모델 계열의 가까운 사례로 한다. `/estimate`는 입력한 차가 어느 묶음에 가까운지 함께 보여 준다.

## Claude Code / Claude Desktop에 연결 (MCP 서버·Skill)

`mcp/server.ts`는 사이트와 같은 데이터·로직을 에이전트 도구로 내놓는 MCP 서버입니다(데이터 도구 4개 + 문서 검색 2개 + 온톨로지 조회 1개, 읽기 전용, DB·인증키 없음). 검증 숫자는 저장소의 `data/*.json`, 매물·낙찰·모델은 로컬 `public/data/`가 있으면 그것, 없으면 배포된 사이트의 같은 JSON을 첫 호출 때 받아 1시간 동안 씁니다. 그래서 clone 후 `npm install`만 하면 됩니다(Node 24 이상). 도구를 왜 이렇게 나눴는지는 [docs/MCP.md](docs/MCP.md).

| 도구 | 하는 일 | 쓰는 데이터·로직 |
|---|---|---|
| `search_auctions` | 지금 입찰 중인 차량 찾기(모델·연식·최저입찰가 상한·승용차만), 마감 지난 회차 빼고 같은 차 회차는 한 줄로 | `live.json`, `lib/live.ts` |
| `estimate_price` | 예상 낙찰가·80% 범위 + 검증 숫자(오차 중앙값, 기간별, 재산 유형별 치우침), 최저입찰가 하한 | `models.json`, `lib/estimate.ts`, `data/metrics.json` |
| `sale_timing` | 회차별 누적 낙찰 비율과 95% 구간, 안 팔리고 끝난 비율(재산 유형 선택) | `data/timing-ci.json` |
| `similar_cars` | 가까운 비슷한 차 묶음 + 같은 계열 최근 실제 낙찰 사례 | `data/clusters.json`, `bids.json`, `lib/cluster.ts` |
| `search_docs` | 방법·검증·한계 질문의 근거 절과 원문 인용(절 단위 BM25, 한글 조사 떼기) | README·docs·Skill 마크다운, `lib/docsearch.ts` |
| `verify_quote` | 답에 쓸 인용이 그 파일 원문의 부분 문자열인지 확인(아니면 `isError`) | 같은 색인 |
| `query_ontology` | 온톨로지 조회: 객체 하나 가져오기(속성·관계·부를 도구와 인자), 관계 따라가기(물건 → 회차·계열·재산 유형·묶음) | 위와 같은 데이터, `lib/ontology.ts`, [docs/ONTOLOGY.md](docs/ONTOLOGY.md) |

잘못된 입력(연식 범위 밖 등), 모르는 모델 계열(비슷한 이름을 알려 줌), 결과 없음은 `isError`와 쉬운 문장으로 돌려줍니다.

```bash
# Claude Code
claude mcp add onbid-car-auction -- node /절대경로/used-car-compare/mcp/server.ts
cp -r skills/onbid-auction ~/.claude/skills/     # 입찰가 질문 때 도구를 부르는 순서·말하는 규칙(Skill)
```

Claude Desktop은 `claude_desktop_config.json`에:

```json
{
  "mcpServers": {
    "onbid-car-auction": { "command": "node", "args": ["/절대경로/used-car-compare/mcp/server.ts"] }
  }
}
```

**실제로 돌린 예** (더 긴 질문 3개의 전체 기록은 사이트 `/agent`. 2026-12-21, `claude -p --mcp-config`에 `--allowedTools "mcp__onbid__*"`, Skill 본문은 `--append-system-prompt`로 붙임, 데이터는 12/20 01:20 수집분). 질문: "온비드에 지금 나온 그랜저 중 개인이 탈 만한 걸 찾아서, 마감이 가장 가까운 한 대의 적당한 입찰가를 알려줘. 몇 회차에 팔리는지도 같이."

```
search_auctions {"query":"그랜저","personalOnly":true}                    → 7대
estimate_price  {"group":"그랜저","year":2011,"km":207257,"property":"불용품"} → 443만 원(80% 235만~835만), 오차 중앙값 24.3%
similar_cars    {"group":"그랜저","year":2011,"km":207257}                → 묶음 + 최근 낙찰 10건
sale_timing     {"property":"불용품"}                                     → 1회차 84.3%(83.9~84.6%)
```

답(앞부분): "마감이 가장 가까운 차는 2011년식 그랜저 2.4(2359cc), 207,257km, 경기도 불용품이고, 예상 낙찰가는 약 443만 원(80% 범위 235만~835만 원)입니다. 다만 최근 비슷한 차들은 이보다 싸게 팔렸습니다. … 이 방식은 실제 낙찰가와 보통 24% 정도 차이가 났습니다(불용품만 보면 25%). … 불용품은 대부분 1회차에 팔리므로, 유찰을 기다려 더 싸게 사려다 놓칠 가능성이 큽니다." 데이터 도구 4개를 부르는 흐름은 `mcp/server.test.ts`가 SDK의 메모리 전송으로 실제 MCP 클라이언트를 붙여 매번 확인합니다.

## 데이터 출처와 처리

| 출처 | API | 이용 조건 |
|---|---|---|
| 한국자산관리공사 온비드 | 차세대 온비드 물건 입찰결과목록, 차량 물건목록 | 공공데이터포털, 이용허락범위 제한 없음 |
| 한국교통안전공단 | 자동차 종합정보 성능점검정보 | 공공데이터포털, 이용허락범위 제한 없음 |

원본에서 발견해 처리한 것:
- 주행거리 수십억 km, 배기량 24,979cc 같은 오기 → 범위 밖이면 비움
- 같은 차의 표기 흔들림(포터Ⅱ/포터2/PORTERⅡ, 소나타/쏘나타) → 모델 계열로 묶음, 전기·하이브리드·리무진은 따로
- 제조사 칸이 절반가량 비어 있음 → 물건명에서 보충(낙찰 건 92% 채움)
- 성능점검 통계 2023-07(15,926,036건), 2025-05(4,513건) 이상값 → DB엔 원본 그대로, 차트에서만 비우고 화면에 표시

방법·검증·한계를 쉬운 말로 정리한 문서: [docs/METHODS.md](docs/METHODS.md)

## License

- 코드: MIT ([LICENSE](LICENSE)).
- 공매 데이터(공공데이터포털에서 받은 온비드 공매 결과·진행 중 공매와 교통안전공단 통계: `data` 브랜치 덤프, 사이트 JSON, 사진)는 코드 라이선스에 들지 않고 각 출처의 이용 조건을 따릅니다.
