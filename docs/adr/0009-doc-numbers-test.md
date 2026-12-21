# 0009. 문서의 숫자를 원본 JSON과 테스트로 대조

- 상태: 채택
- 날짜: 2026-12-18 ([006c21f](https://github.com/nopgae/used-car-compare/commit/006c21f)).
- 넓힌 것:
  - `/timing` 본문 숫자: [54411c6](https://github.com/nopgae/used-car-compare/commit/54411c6)(2026-12-20)
  - 문서 검색 평가: [579a0f2](https://github.com/nopgae/used-car-compare/commit/579a0f2)(2026-12-21)

## 맥락

- README와 METHODS의 검증 숫자(오차 중앙값, 범위 적중, 회차별 비율 …)는 손으로 옮겨 적은 것입니다.
- 매일 실행과 재계산으로 `data/metrics.json`·`timing-ci.json`이 바뀌면, 문서 숫자가 조용히 낡습니다.

## 결정

- Vitest 테스트 [docs/numbers.test.ts](../numbers.test.ts)가 숫자를 다시 만들어 대조합니다.
  - 원본: `data/metrics.json`, `clusters.json`, `timing-ci.json`
  - 문서가 쓰는 형식 그대로 숫자를 만들고, README·METHODS에 없는 숫자를 목록으로 보여 줍니다.
- 문서 검색 평가 숫자(hit@1·hit@3)도 지금 문서로 다시 계산해 SEARCH-EVAL.md·README와 대조합니다. 문서를 고치면 색인이 바뀌기 때문입니다.

## 검토한 대안

따로 비교한 기록은 없습니다. 숫자를 문서에 계속 적되 원본과 어긋나면 테스트가 실패하게 하는 쪽을 바로 택했습니다.

## 결과

- 검증 숫자를 다시 계산하면, 문서가 따라올 때까지 테스트가 실패합니다.
  - 새 clone에서 최신 데이터로 `evaluate`를 돌리면 이 테스트가 실패하는 것이 정상입니다. 그 이유를 README 로컬 절차에 적었습니다([54411c6](https://github.com/nopgae/used-car-compare/commit/54411c6)).
- 문서 한 줄을 고치자 검색 순위가 바뀌어 평가 숫자가 달라진 일이 두 번 있었습니다. 이 테스트는 지금 문서로 다시 계산하므로, 바뀐 숫자를 문서에 반영해야 통과합니다.
  - [22ef65a](https://github.com/nopgae/used-car-compare/commit/22ef65a): hit@1 11 → 10/22
  - [37dde6b](https://github.com/nopgae/used-car-compare/commit/37dde6b): hit@3 18 → 17/22
  - 두 번 다 질문이나 문서를 숫자에 맞춰 고치지 않고, 바뀐 숫자를 그대로 적었습니다.
- 대가:
  - 문서를 고칠 때마다 테스트를 돌려야 합니다.
  - 숫자 형식(소수 자릿수, 쉼표)을 바꾸면 테스트도 같이 고쳐야 합니다.

## 어떻게 정했나

Claude Code와 대화하며 정했습니다.
