# 공매 데이터 온톨로지

이 저장소의 데이터(낙찰 결과, 진행 중 공매, 모델, 묶음, 회차 비율, 검증 숫자)를 **객체 타입·관계 타입·행동 타입**으로 나눠 본 것입니다. Palantir Foundry 온톨로지의 객체(Object)·링크(Link)·액션(Action) 구분을 빌렸습니다. 사용자가 온톨로지를 하나 구성해 보고 싶다고 해서 만들었고, Claude Code와 함께 작성했습니다([ADR 0011](adr/0011-ontology.md)).

새 계산이나 새 숫자는 없습니다. 사이트와 MCP 도구가 이미 쓰는 값을 객체로 묶고, 그 사이를 따라갈 수 있게 했을 뿐입니다.

- 정의와 조회: [lib/ontology.ts](../lib/ontology.ts)
- 온톨로지 파일: [data/ontology.json](../data/ontology.json) (`npm run ontology`). 스키마, 타입별 객체 수, 작은 타입(모델 계열·재산 유형·묶음)의 인스턴스가 들어 있습니다. 물건·회차는 수만 개라 수만 적었습니다.
- 에이전트 도구: MCP `query_ontology` ([mcp/server.ts](../mcp/server.ts))

## 왜 이렇게 나눴나

공매 질문은 대개 "이 차"에서 시작해 옆으로 번집니다. "이 차는 몇 회차째지?", "이런 유형은 보통 언제 팔려?", "비슷한 차는 얼마에 팔렸어?" 같은 식입니다. 지금까지는 도구마다 입력을 따로 넣어야 했습니다. 온톨로지는 물건 하나를 가운데 두고, 거기서 회차·모델 계열·재산 유형·묶음으로 건너가게 합니다.

| 객체 타입 | 뜻 | 키 | 어디서 오나 |
|---|---|---|---|
| `AuctionItem` 공매 물건 | 차 한 대(또는 한 묶음 물건) | 물건관리번호 | `bids.json`(낙찰), `live.json`(진행 중 공매) |
| `Round` 회차 | 그 물건의 공고 한 번 | 물건관리번호~공매조건번호 | 같음 |
| `ModelGroup` 모델 계열 | 쏘나타, 포터 같은 계열 | 계열 이름 | 물건의 `group`, 추정 모델은 `models.json` |
| `PropertyType` 재산 유형 | 불용품, 압류재산, 파산자산 등 | 유형 이름 | 물건의 `property`, `timing-ci.json`·`metrics.json`의 유형별 행 |
| `SimilarCluster` 비슷한 차 묶음 | k-평균 묶음 | 1~k | `clusters.json` |

- **물건과 회차를 나눈 이유:** 한 물건이 여러 회차로 공고됩니다. 압류재산은 최저입찰가를 감정가의 10%씩 낮춘 회차를 한꺼번에 올립니다. 그래서 진행 중 공매의 "몇 대"와 "몇 줄"이 다릅니다(`search_auctions`가 차 단위로 묶는 이유와 같음).
- **처분 기관을 객체로 두지 않은 이유:** 낙찰 결과(`bids.json`)에 기관 칸이 없습니다. 기관은 진행 중 공매에만 있어 물건의 속성(`org`)으로 두었습니다.
- **재산 유형을 객체로 둔 이유:** 회차 비율(`sale_timing`)과 추정 오차(`metrics.json`의 `byProperty`)가 이미 유형별로 계산돼 있습니다. 유형이 자기 숫자를 가진 객체가 됩니다.

**관계 타입**

| 관계 | 방향 | 역방향 |
|---|---|---|
| `rounds` | 물건 → 회차(여럿) | `item` |
| `modelGroup` | 물건 → 모델 계열 | `items` |
| `propertyType` | 물건 → 재산 유형 | `items` |
| `cluster` | 물건 → 묶음 | 없음 |

`cluster`는 `similar_cars` 도구와 같은 규칙(오늘 기준 차령과 추정 시세)으로 정합니다. 추정 모델이 있는 계열이고 연식·주행거리가 있을 때만 생깁니다.

**행동 타입**: 읽기 전용입니다. 온톨로지가 계산하지 않고, 이미 있는 도구를 그 객체의 값으로 부를 인자를 돌려줍니다.

| 행동 | 붙는 객체 | 부르는 도구 |
|---|---|---|
| 낙찰가 추정 | 물건(계열·연식·주행거리, 열린 회차가 있으면 최저입찰가와 재산 유형까지), 모델 계열(연식·주행거리는 채워 넣음) | `estimate_price` |
| 비슷한 차 | 물건 | `similar_cars` |
| 회차별 낙찰 비율 | 재산 유형, 물건 | `sale_timing` |

## 쓰는 법

`query_ontology`의 입력은 `type`, `id`, `link`(+ `limit`·`offset`)입니다.

- 아무것도 안 주면 스키마
- `type`만 주면 작은 타입의 id 목록
- `type`+`id`면 객체 하나
- `type`+`id`+`link`면 그 관계로 이어진 객체들(최근 것부터)

## 예시 질문 3개와 실제 출력

아래는 2026-12-21 배포 데이터(`dataAsOf` 2026-12-21T04:54Z)로 MCP 서버에 직접 붙어 부른 결과입니다. JSON은 한 줄로 줄이고 일부 칸을 뺐습니다(뺀 곳은 `…`).

### 1. "이 K8 공매(2026-10487-001)는 어떤 물건이고, 무엇으로 더 볼 수 있어?"

`{"type":"AuctionItem","id":"2026-10487-001"}`

```json
{"type": "AuctionItem", "id": "2026-10487-001",
 "properties": {"name": "기아자동차 K8 2022(년식) 2497(배기량)", "category": "승용차", "group": "K8", "year": 2022, "km": 115381,
                "property": "압류재산", "region": "인천광역시", "org": "한국자산관리공사", "status": "입찰 중"},
 "links": {"rounds": 11, "modelGroup": "K8", "propertyType": "압류재산", "cluster": null},
 "actions": [{"tool": "sale_timing", "args": {"property": "압류재산"}}]}
```

- 회차가 11개입니다.
- K8 계열은 추정 모델이 없습니다(`models.json`에 없음, 낙찰 30건 이상인 계열만 모델이 있음). 그래서 `cluster`가 비어 있고, 행동도 `sale_timing` 하나뿐입니다. 행동 목록에 `estimate_price`가 없습니다.

### 2. "그 물건의 회차를 따라가 보면?"

`{"type":"AuctionItem","id":"2026-10487-001","link":"rounds","limit":3,"offset":8}` (최근 것부터라 가장 오래된 3개)

```json
{"link": "rounds", "matched": 11, "offset": 8, "nextOffset": null,
 "objects": [
  {"type": "Round", "id": "2026-10487-001~6258494", "properties": {"status": "입찰 중", "date": "2027-01-06 17:00", "minBid": 9900000, "appraisal": 11000000, …}},
  {"type": "Round", "id": "2026-10487-001~6258475", "properties": {"status": "입찰 중", "date": "2026-12-23 17:00", "minBid": 11000000, "appraisal": 11000000, …}},
  {"type": "Round", "id": "2026-10487-001~6100096", "properties": {"status": "낙찰", "date": "2026-09-17 11:00", "minBid": 11000000, "price": 14999999, "bidders": 18, …}}]}
```

- 2026-09-17에 18명이 입찰해 1,499만 9,999원에 낙찰됐습니다.
- 같은 물건관리번호로 2026-12-23부터 다시 공고됐고, 최저입찰가가 1,100만 원에서 2주마다 110만 원씩 내려갑니다(첫 출력의 회차 11개 = 낙찰 1 + 새 공고 10).
- 다시 공고된 이유는 데이터에 없습니다. 물건 상태를 정할 때는 열린 회차를 낙찰보다 먼저 봅니다. 그래서 1번에서 `status`가 "입찰 중"입니다.

### 3. "압류재산은 추정이 얼마나 틀렸고, 지금 어떤 물건이 있어?"

`{"type":"PropertyType","id":"압류재산"}` 뒤에 `{"type":"PropertyType","id":"압류재산","link":"items","limit":1,"offset":1}`

```json
{"type": "PropertyType", "id": "압류재산",
 "properties": {"saleTiming": {"items": 1176, "note": "sale_timing 계산에 들어간 물건 수(첫 회차 2018-04 이후)"},
                "validation": {"n": 87, "medianAbsPctError": 0.338, "bias": 0.033, "interval80Coverage": 0.69}},
 "links": {"items": 1337},
 "actions": [{"tool": "sale_timing", "args": {"property": "압류재산"}}]}
```

```json
{"link": "items", "matched": 1337, "offset": 1, "nextOffset": 2,
 "objects": [{"type": "AuctionItem", "id": "2026-19446-001",
   "properties": {"name": "현대자동차 포터 Ⅱ(PORTER Ⅱ) 2018(년식)", "category": "기타차량", "group": "포터", "year": 2018, "km": 101817, "property": "압류재산", "status": "입찰 중", …},
   "links": {"rounds": 9, "modelGroup": "포터", "propertyType": "압류재산", "cluster": "1"},
   "actions": [{"tool": "estimate_price", "args": {"group": "포터", "year": 2018, "km": 101817, "minBid": 8500000, "property": "압류재산"}},
               {"tool": "similar_cars", "args": {"group": "포터", "year": 2018, "km": 101817}},
               {"tool": "sale_timing", "args": {"property": "압류재산"}}]}]}
```

- `validation`은 `estimate_price`가 `property`를 받았을 때 주는 값과 같습니다(검증 87건, 오차 중앙값 33.8%, 80% 범위 적중 69%).
- `links.items` 1,337은 온톨로지에 들어 있는 압류재산 물건 수입니다(낙찰 + 진행 중). `saleTiming.items` 1,176과 범위가 다릅니다.
- 포터는 추정 모델이 있어 행동 세 개가 모두 붙습니다. `estimate_price` 인자에 열린 회차의 최저입찰가와 재산 유형이 이미 채워져 있습니다.

## 한계

- **회차가 다 있지 않습니다.** 사이트 JSON에는 낙찰한 회차와 공고 중인 회차만 있고, 유찰된 지난 회차는 없습니다. 그래서 `rounds`는 "지금까지의 전체 회차"가 아닙니다. 전체 회차 분석은 `sale_timing`(DB에서 계산)을 쓰세요.
- **원본 분류의 오류가 그대로 보입니다.** 예를 들어 물건명이 "마세라티 콰트로포르테"인 진행 중 물건이 `포르테` 계열로 잡혀 있습니다(2026-08323-002). 온톨로지는 이런 오류를 고치지 않고, 관계를 따라가면 오히려 드러냅니다.
- `cluster` 관계는 오늘 날짜로 계산합니다. 지난 낙찰 물건이 그때 어느 묶음이었는지가 아닙니다.
- 물건의 속성(이름·연식·주행거리·재산 유형)은 가장 늦은 회차의 값입니다.
