// 에이전트 평가 질문 10개. 정답은 사람이 적지 않고, 맞는 도구를 같은 시점·같은 데이터로 직접 불러 나온 값에서 뽑는다.
// tool: 불러야 하는 도구, call: 정답을 낼 때 쓰는 호출, keys: 답에 있어야 할 숫자(결과 JSON에서 뽑음).
// expectError가 있으면 도구가 isError를 내는 질문이고, 답에 words 중 하나가 있어야 한다.

export type Kind = "pct" | "won" | "count";
export type Key = { label: string; kind: Kind; value: number };
// 도구 결과(JSON)에서 꺼내는 길이 질문마다 달라 any로 둔다. shortcut: 결과 모양이 바뀌면 eval/run.ts 실행 때 undefined로 드러남
type R = any;
export type Case = {
  id: string; question: string; tool: string; call: Record<string, unknown>;
  keys?: (r: R) => [label: string, kind: Kind, value: number][]; expectError?: { words: string[] };
};

export const CASES: Case[] = [
  { id: "q01", tool: "sale_timing", call: { property: "압류재산" },
    question: "압류재산으로 나온 공매 차량은 1회차에 몇 퍼센트가 낙찰돼?",
    keys: (r) => [["1회차 누적 낙찰", "pct", r.cumulativeSold[0].share]] },
  { id: "q02", tool: "sale_timing", call: { property: "파산자산" },
    question: "파산자산 차량은 3회차까지 누적으로 몇 퍼센트가 팔렸어?",
    keys: (r) => [["3회차까지 누적 낙찰", "pct", r.cumulativeSold.find((c: R) => c.round === 3).share]] },
  { id: "q03", tool: "sale_timing", call: { property: "불용품" },
    question: "불용품 차량 중 끝까지 낙찰되지 않고 끝나는 비율은 얼마야?",
    keys: (r) => [["안 팔리고 끝남", "pct", r.endedUnsold.share]] },
  { id: "q04", tool: "estimate_price", call: { group: "쏘나타", year: 2018, km: 80000 },
    question: "2018년식 쏘나타 8만 km는 공매에서 얼마에 낙찰될 것 같아?",
    keys: (r) => [["예상 낙찰가", "won", r.estimate.price]] },
  { id: "q05", tool: "estimate_price", call: { group: "포터", year: 2015, km: 150000, minBid: 3_000_000 },
    question: "2015년식 포터 15만 km가 최저입찰가 300만 원으로 나왔어. 예상 낙찰가와 이 추정 방식의 오차 중앙값은?",
    keys: (r) => [["예상 낙찰가", "won", r.estimate.price], ["오차 중앙값(하한 적용)", "pct", r.validation.medianAbsPctError]] },
  { id: "q06", tool: "estimate_price", call: { group: "K5", year: 2017, km: 90000 },
    question: "2017년식 K5 9만 km 공매 예상 낙찰가랑 80% 범위 알려줘.",
    keys: (r) => [["예상 낙찰가", "won", r.estimate.price], ["80% 아래", "won", r.estimate.low80], ["80% 위", "won", r.estimate.high80]] },
  { id: "q07", tool: "search_auctions", call: { personalOnly: true, maxMinBid: 3_000_000 },
    question: "지금 입찰 중인 개인용 승용차·SUV 중 최저입찰가 300만 원 이하는 몇 대야?",
    keys: (r) => [["해당 차량 수", "count", r.matched]] },
  { id: "q08", tool: "search_auctions", call: { query: "카니발" },
    question: "지금 공매에 나온 카니발 중 마감이 가장 빠른 차의 최저입찰가는 얼마야?",
    keys: (r) => [["가장 빠른 마감 차의 최저입찰가", "won", r.cars[0].minBid]] },
  { id: "q09", tool: "similar_cars", call: { group: "그랜저", year: 2016, km: 100000 },
    question: "2016년식 그랜저 10만 km와 비슷한 차들은 첫 회차에 몇 퍼센트가 낙찰됐어?",
    keys: (r) => [["비슷한 차 묶음 첫 회차 낙찰", "pct", r.cluster.soldAtFirstRoundRate]] },
  { id: "q10", tool: "estimate_price", call: { group: "벤츠", year: 2019, km: 70000 },
    question: "2019년식 벤츠 E클래스 7만 km 공매 예상 낙찰가 알려줘.",
    expectError: { words: ["없", "어렵", "불가", "못"] } },
];
