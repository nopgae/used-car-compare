# 0007. 같은 데이터와 로직을 MCP 서버로: 질문 단위 도구, DB 없이

- 상태: 채택
- 날짜: 2026-12-21 ([13d500b](https://github.com/nopgae/used-car-compare/commit/13d500b)).
- 같은 날 이어진 것:
  - Skill: [814d0db](https://github.com/nopgae/used-car-compare/commit/814d0db)
  - 문서 검색 도구: [579a0f2](https://github.com/nopgae/used-car-compare/commit/579a0f2)
  - 쪽 넘기기: [22ef65a](https://github.com/nopgae/used-car-compare/commit/22ef65a)
  - 평가 다시 돌림: [37dde6b](https://github.com/nopgae/used-car-compare/commit/37dde6b)

## 맥락

- 사이트에 있는 낙찰가 추정, 회차 분석, 비슷한 차 묶음을 에이전트(Claude Code, Claude Desktop)도 쓸 수 있게 하려 했습니다.
- 지켜야 할 조건이 셋 있었습니다.
  - 숫자는 사이트와 같아야 합니다.
  - 저장소를 받기만 하면 DB와 인증키 없이 돌아야 합니다.
  - 에이전트가 추정값을 확정처럼 말하지 않게 해야 합니다.

## 결정

- 공식 TypeScript SDK(`@modelcontextprotocol/sdk`)로 stdio MCP 서버 [mcp/server.ts](../../mcp/server.ts)를 만들었습니다.
- 데이터 도구 4개는 입찰하려는 사람이 묻는 질문 4개에 하나씩 대응합니다.
  - `search_auctions`: 지금 뭐가 나와 있나
  - `estimate_price`: 얼마쯤에 팔릴까
  - `sale_timing`: 기다리면 어떻게 되나
  - `similar_cars`: 그 추정의 근거는 뭔가
- 같은 날 문서 검색 도구 2개(`search_docs`·`verify_quote`)를 더해 6개가 됐습니다([0008](0008-bm25-doc-search.md)).
- 새 계산을 만들지 않았습니다. 사이트가 쓰는 `lib/` 함수와 미리 계산한 `data/*.json`을 그대로 씁니다. `/estimate` 안에 있던 '비슷한 사례 고르기'와 '가까운 묶음 찾기'를 `lib/`로 옮겨 화면과 서버가 같이 씁니다.
- 읽기 전용입니다. 데이터는 첫 도구 호출 때 읽습니다. 매물·낙찰 JSON이 로컬에 없으면 배포된 사이트의 같은 파일을 받습니다.
- 추정 결과에는 80% 범위와 검증 오차를 붙여 돌려줍니다. 부르는 순서와 숫자를 말하는 규칙은 Agent Skill([skills/onbid-auction/SKILL.md](../../skills/onbid-auction/SKILL.md))에 둡니다.
- 설계 이유는 [docs/MCP.md](../MCP.md)에 있습니다.

## 검토한 대안

[docs/MCP.md](../MCP.md) 1절에 있는 비교입니다.

- **"공매 데이터 조회" 도구 하나에 옵션을 많이 붙이기:** 에이전트가 매번 옵션 조합을 추론해야 해서 틀리기 쉽습니다.
- **함수마다 잘게 쪼개기**(계수 조회, 예측, 하한 적용 …): 호출 순서를 에이전트가 맞춰야 합니다.
- **"추정을 확정처럼 말하지 말라"를 프롬프트로만 시키기:** 에이전트가 잊을 수 있습니다. 그래서 검증 숫자를 도구 결과 안에 넣었습니다.

## 결과

- clone만으로 돕니다. 테스트([mcp/server.test.ts](../../mcp/server.test.ts))는 SDK의 메모리 전송으로 실제 클라이언트를 붙여 도구 목록과 오류 처리를 확인합니다.
- 에이전트 평가 10문항(`claude -p`, 질문당 한 번)은 첫 실행에서 통과 10/10이었습니다([docs/EVAL.md](../EVAL.md), `data/agent-eval/`).
  - q07에서 도구가 한 번에 30대까지만 돌려줘서 에이전트가 검색어를 바꿔 가며 7번 불렀습니다.
  - 고친 것: `offset`·`nextOffset`을 넣고, 도구 설명과 Skill에 "몇 대냐는 질문은 `matched`로 답한다"를 적었습니다.
  - 다시 돌린 결과(`data/agent-eval-v2/`, `node eval/compare.ts`): 통과 10/10은 그대로이고, 도구 호출이 20번에서 14번(q07 7번 → 1번)으로 줄었습니다.
  - 다만 줄어든 것은 설명·Skill 문장 덕입니다. 쪽 넘기기는 이 평가에서 쓰이지 않았습니다.
- q07 기록을 읽다가 원본 차종이 '승용차'로 잘못 든 소형 화물 10대를 찾았습니다. 개인용 승용차 필터를 고쳤습니다([0dfa4a6](https://github.com/nopgae/used-car-compare/commit/0dfa4a6)).
- 대가와 한계:
  - 데이터는 하루 두 번만 갱신됩니다.
  - 낙찰 30건 미만 계열(수입차 대부분)은 추정하지 않습니다.
  - 평가는 10문항을 한 번씩 돌린 작은 것이고, 질문을 도구를 만든 쪽(Claude Code)이 썼습니다.

## 어떻게 정했나

- MCP 서버와 Skill을 만드는 것은 사용자 요청입니다.
- 도구를 나누는 단위, 읽기 전용·DB 없음, 검증 숫자를 결과에 넣는 것, 평가를 보고 도구 설명을 고친 것은 Claude Code와 대화하며 정했습니다.
