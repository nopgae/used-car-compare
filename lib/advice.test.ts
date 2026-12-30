import { expect, test } from "vitest";
import { answer, blockReason, facts, findings, formOf, inputOf, intentOf, judge, nextStep, QUESTIONS, retailCost, rooms, roomText, sideCosts, taxRate, type Input } from "./advice";
import type { Listing } from "./data";
import type { CarDetail } from "./detail";

const car = (x: Partial<Listing> = {}): Listing => ({
  id: "A~1", name: "기아 모닝 998cc", category: "승용차", group: "모닝", special: false, year: 2016, km: 110_000, region: null, org: null, property: "불용품",
  appraisal: null, minBid: 2_000_000, failedRounds: 0, bidEnd: null, predicted: 3_000_000, low: null, high: null, img: null, ...x,
});
const d = (etc: string, x: Partial<CarDetail> = {}): CarDetail => ({ etc, terms: null, cautions: null, appraisals: [], ...x });
const keys = (etc: string, l = car()) => findings(l, d(etc)).map((f) => f.key);
const man = 10_000;
const input = (x: Partial<Input> = {}): Input => ({
  block: null, repairs: [], retail: [1000 * man], taxRate: 0.07, transfer: 3 * man, tow: { low: 7 * man, high: 17 * man }, other: 0, margin: 50 * man, minBid: 500 * man, predicted: 700 * man, ...x,
});

// 문장은 실제 공고에서 본 모양
test("findings reads each defect from the notice and keeps the sentence", () => {
  expect(keys("차량 스크레치 및 고전압배터리 불량, 시동 불가.")).toEqual(["hv", "start", "scratch"]);
  expect(keys("노후로 인한 엔진고장")).toEqual(["engine"]);
  expect(keys("클러치 변속불가\n운행불가\n밧데리 교환")).toEqual(["gear", "drive", "battery"]);
  expect(keys("뒷도어(운전석 측) 개폐불량 및 에어컨 작동불능 상태임.")).toEqual(["door", "aircon"]);
  expect(keys("- 견인차량 필요여부: 필요")).toEqual(["tow"]);
  expect(keys("1. 차량 내, 외부 부식 흔적이 있으며 군 상징은 낙찰자가 지워야 합니다.").sort()).toEqual(["paint", "rust"]);
  expect(keys("본 차량은 방전되어 시동불가 상태이고 조향장치의 이상으로 운행 중단된 점과 전면 유리파손 및 상·하부가 부식된 상태임을 참고바랍니다.").sort()).toEqual(["battery", "frame", "glass", "start", "steer"]);
  expect(keys("■ 수리필요 부위\n- 뒷범퍼 깨짐\n- 조수석 휀다 찌그러짐").sort()).toEqual(["bumper", "damage"]);
  expect(keys("● 차량별 특이사항 : 안경집 열림,앞범퍼 기스,운전석 문짝 찍히고 까짐")).toEqual(["scratch"]);
  expect(keys("저당채무 인수조건")).toEqual(["debt"]);
  const line = "감정평가표(특이사항:차량키1개,전/후 범퍼 파손,타이어4본 교환요함,운전석 슬라이딩 도어 작동불능) 및 현물 확인 후 입찰바람.";
  const f = findings(car(), d(line));
  expect(f.map((x) => [x.key, x.cost?.low, x.lines[0]])).toEqual([["door", undefined, line], ["bumper", 70 * man, line], ["tire", 40 * man, line]]);
});

test("findings leaves out advice, denials and work already done", () => {
  for (const s of [
    "무사고", "침수 등 사고 없음", "- 견인차량 필요여부: 불필요", "- 수리 필요사항: 무", "사용처 표식 부착물 제거 완료 상태", "- 스티커 제거 흔적 있음", "- 스페어타이어 없음",
    "- 범퍼 커버, 프런트범퍼교환 등\n- 자동차공업사 수리 완료",
    "- 엔진상태, 조향장치, 배터리상태, 내 외관 및 하부 부식 및 손상 등 종합적인 사항 등 차량의 세부적 상태는 실사하시어 확인하시기 바랍니다.",
  ]) expect(keys(s), s).toEqual([]);
});

test("amounts are filled only for domestic passenger cars, except what the notice itself states", () => {
  expect(findings(car(), d("배터리 방전 상태임."))[0]).toMatchObject({ kind: "price", cost: { low: 8 * man, high: 28 * man } });
  for (const l of [car({ name: "벤츠 E200", group: null }), car({ name: "현대 포터Ⅱ", group: "포터", category: "기타차량" }), car({ special: true })])
    expect(findings(l, d("배터리 방전 상태임."))[0]).toMatchObject({ kind: "ask", cost: null });
  expect(findings(car(), d("- 한전 CIP 및 이미지를 제거하여야 하고\n- 도색비용은 통상 1~2백만원 소요되니 비용을 감안"))).toMatchObject([{ key: "paint", kind: "price", cost: { low: 100 * man, high: 200 * man } }]);
});

test("a tire amount needs the count in the notice; one tire is left to the user", () => {
  expect(findings(car(), d("타이어4본 교환요함"))[0]).toMatchObject({ key: "tire", kind: "price", cost: { low: 40 * man, high: 100 * man } });
  expect(findings(car(), d("우측 뒷자석 타이어 내려앉았습니다"))[0]).toMatchObject({ key: "tire1", kind: "ask", cost: null });
});

test("facts says what the notice states and null when it is silent", () => {
  const of = (etc: string) => Object.fromEntries(facts(car(), d(etc)).map((f) => [f.label, f.value]));
  expect(of("현장방문하여 확인가능")).toMatchObject({ 연료: null, 사고: null, "고장·흠": null, 시동: null, 보관: null });
  expect(of("무사고")).toMatchObject({ 사고: "없다고 적힘" });
  expect(of("- 내 차 피해: 2회(1,329,700원)")).toMatchObject({ 사고: "있다고 적힘" });
  expect(of("- 사고가 있었는지 여부는 알 수 없음")).toMatchObject({ 사고: "알 수 없다고 적힘" });
  expect(of("장기보관중으로 배터리방전으로 시동이 불가할 수 있습니다.")).toMatchObject({ 시동: "안 걸릴 수 있다고 적힘", 보관: "오래 세워 둠" });
  expect(of("대금 완납 후 명의이전 서류를 제출한 후 차량인수 및 운행이 가능함.")).toMatchObject({ 시동: null });
});

test("taxRate and blockReason", () => {
  expect([car(), car({ name: "현대 쏘나타", group: "쏘나타" }), car({ name: "그랜저", group: "그랜저", category: "기타차량" }), car({ name: "현대 포터Ⅱ", group: "포터", category: "화물차" })].map(taxRate)).toEqual([0.04, 0.07, 0.07, 0.05]);
  expect(blockReason(car())).toBeNull();
  expect(blockReason(car({ scrap: true }))).toMatch("폐차");
  expect(blockReason(car({ name: "저속전기자동차 5대" }))).toMatch("여러 대");
  expect(blockReason(car(), d("지분(총면적 1㎡ 100분의99 지분)"))).toMatch("지분");
});

// 손 계산: 소매 1,000만, 수리 8~28만, 탁송 7~17만, 이전 3만, 여유 50만, 취득세 7%
//  소매로 살 때 드는 돈 = 1000 × 1.07 + 3 = 1,073만
//  낮음 = (1073 − 28 − 17 − 3 − 50) ÷ 1.07 = 975 ÷ 1.07 = 911.21 → 911만
//  높음 = (1073 −  8 −  7 − 3 − 50) ÷ 1.07 = 1005 ÷ 1.07 = 939.25 → 939만
//  본전 소매가 = (700 × 1.07 + 68 − 3) ÷ 1.07 = 760.7만, (749 + 98 − 3) ÷ 1.07 = 788.8만
const battery = { label: "배터리", kind: "price" as const, cost: { low: 8 * man, high: 28 * man } };
test("judge matches the hand calculation", () => {
  const r = judge(input({ repairs: [battery] }));
  expect(r.max).toEqual({ low: 911 * man, high: 939 * man });
  expect([r.need!.low, r.need!.high].map((n) => Math.round(n / 1000) / 10)).toEqual([760.7, 788.8]);
  expect(r.verdict).toBe("bid");
  // 최대 입찰가에 사면 든 돈이 소매로 살 때 드는 돈을 넘지 않고, 1만원만 더 써도 넘는다
  expect(911 * man * 1.07 + 98 * man).toBeLessThanOrEqual(retailCost(input(), 1000 * man));
  expect(912 * man * 1.07 + 98 * man).toBeGreaterThan(retailCost(input(), 1000 * man));
  // 소매가 둘: 낮은 쪽은 낮은 값으로, 높은 쪽은 높은 값으로
  expect(judge(input({ repairs: [battery], retail: [1000 * man, 1100 * man] })).max).toEqual({ low: 911 * man, high: 1039 * man });
});

// 손 계산(경차 4%): 소매 650·720만, 예상 229만, 최저 120만, 이전 3만, 탁송 2.5~20만, 여유 30만, 고칠 곳 없음
//  소매로 살 때 드는 돈 = 650 × 1.04 + 3 = 679만, 720 × 1.04 + 3 = 751.8만
//  최대 입찰가 = (679 − 3 − 20 − 30) ÷ 1.04 = 601.9 → 601만, (751.8 − 3 − 2.5 − 30) ÷ 1.04 = 688.8 → 688만
//  수리비 한도 = 679 − 229 × 1.04 − 53 = 387.8 → 387만, 751.8 − 238.16 − 35.5 = 478.1 → 478만. 최저가에 사면 679 − 124.8 − 53 = 501.2 → 501만
//  본전 소매가 = (238.16 + 2.5 + 30) ÷ 1.04 = 260.3만, (238.16 + 20 + 30) ÷ 1.04 = 277.1만
test("retail also pays tax and transfer: a light car by hand", () => {
  const i = input({ retail: [650 * man, 720 * man], taxRate: 0.04, tow: { low: 2.5 * man, high: 20 * man }, margin: 30 * man, minBid: 120 * man, predicted: 229 * man }), r = judge(i);
  expect(r).toMatchObject({ verdict: "bid", max: { low: 601 * man, high: 688 * man }, room: { target: { low: 387 * man, high: 478 * man }, min: { low: 501 * man } } });
  expect([r.need!.low, r.need!.high].map((n) => Math.round(n / 1000) / 10)).toEqual([260.3, 277.1]);
  const says = answer("엔카가 나아?", { input: i, result: r, bias: null, facts: [] }).join(" ");
  expect(says).toMatch("650만원짜리를 사면 취득세와 이전등록비를 더해 679만원이 듭니다");
  expect(says).toMatch("260만원~277만원은 돼야 본전입니다(여유 30만원 포함)");
  // 다른 비용이 없으면 소매가와 같은 값까지 적을 수 있다
  expect(judge(input({ tow: { low: 0, high: 0 }, margin: 0 })).max).toEqual({ low: 1000 * man, high: 1000 * man });
});

test("judge at the edges", () => {
  const huge = judge(input({ repairs: [{ label: "도색", kind: "price", cost: { low: 1100 * man, high: 1200 * man } }] }));
  expect([huge.verdict, huge.max!.high < 0]).toEqual(["retail", true]); // 수리비가 소매가보다 큼
  expect(judge(input({ retail: [] }))).toMatchObject({ verdict: "unknown", max: null, need: { low: expect.closeTo((806 / 1.07) * man, 0) } }); // 가격 미입력
  expect(judge(input({ minBid: 950 * man }))).toMatchObject({ verdict: "retail", why: expect.stringContaining("최저입찰가") });
  // 최대 입찰가(수리 없음)는 937~946만: 예상가가 아래·사이·위
  expect([937, 938, 947].map((p) => judge(input({ predicted: p * man })).verdict)).toEqual(["bid", "unknown", "retail"]);
  expect(judge(input({ predicted: null }))).toMatchObject({ verdict: "unknown", max: { low: 937 * man } });
  expect(judge(input({ predicted: 300 * man, minBid: 500 * man })).target).toBe(500 * man);
  expect(judge(input({ block: "폐차" }))).toMatchObject({ verdict: "unknown", max: null, need: null });
});

// 손 계산: 소매 1,000만, 예상 700만, 최저 500만, 이전 3만, 여유 50만, 탁송 7~17만, 7%
//  예상가에 살 때 = 1073 − 749 − 3 − 50 − (17~7) = 254 ~ 264만, 최저가에 살 때 = 1073 − 535 − 53 − (17~7) = 468 ~ 478만
test("the repair allowance is known even when the repair cost is not", () => {
  const door = { label: "문", kind: "ask" as const, cost: null }, start = { label: "시동", kind: "inspect" as const, cost: null };
  const want = { target: { low: 254 * man, high: 264 * man }, min: { low: 468 * man, high: 478 * man } };
  for (const repairs of [[], [battery], [door], [start]]) expect(judge(input({ repairs })).room).toEqual(want);
  const i = input({ repairs: [door, battery] }), r = judge(i);
  expect(r).toMatchObject({ verdict: "unknown", max: null, known: { low: 911 * man, high: 939 * man } });
  expect(rooms(i, r)[0]).toBe("예상 낙찰가 700만원에 사면, 수리비가 254만원을 넘지 않아야 소매보다 이득입니다.");
  expect(answer("얼마까지 써도 돼?", { input: i, result: r, bias: null, facts: [] }).join(" ")).toMatch("최대 입찰가가 아닙니다");
  // 점검이 먼저면 알려진 수리비만 뺀 값도 내지 않는다
  expect(judge(input({ repairs: [start] }))).toMatchObject({ max: null, known: null, why: expect.stringMatching(/^점검 전에는/) });
  // 모르는 수리비를 0원으로 쳐도 이미 비싸면 견적 없이 소매가 낫다고 한다
  expect(judge(input({ repairs: [door], predicted: 950 * man }))).toMatchObject({ verdict: "retail", max: null });
  expect(judge(input({ retail: [], repairs: [door] })).room).toBeNull();
});
test("roomText when little or nothing is left for repairs", () => {
  expect(roomText(900 * man, { low: -20 * man, high: -10 * man }, "예상 낙찰가")).toMatch("이득이 없습니다");
  expect(roomText(900 * man, { low: -5 * man, high: 5 * man }, "예상 낙찰가")).toMatch("적게 드는 경우에만");
});
test("sideCosts adds tax at the expected price and leaves the margin out", () => {
  const i = input();
  expect(sideCosts(i, judge(i))).toEqual({ bid: 700 * man, total: { low: 59 * man, high: 69 * man } });
});

test("judge does not calculate before an inspection or a missing quote, and does after it", () => {
  const start = { label: "시동이 안 걸림", kind: "inspect" as const, cost: null };
  expect(judge(input({ repairs: [start, battery] }))).toMatchObject({ verdict: "unknown", max: null, need: null });
  expect(judge(input({ repairs: [{ label: "문", kind: "ask", cost: null }] }))).toMatchObject({ max: null, why: expect.stringContaining("견적") });
  expect(judge(input({ repairs: [{ ...start, cost: { low: 100 * man, high: 100 * man } }] })).max).toEqual({ low: 843 * man, high: 853 * man });
  expect(judge(input({ repairs: [{ label: "긁힘", kind: "option", cost: null }] })).max).not.toBeNull();
});

test("the fixed questions are understood, other questions are refused", () => {
  expect(QUESTIONS.map(intentOf)).toEqual(["max", "repair", "retail", "price", "cost", "risk"]);
  for (const [q, want] of [
    ["수리비 감안하면 얼마까지 적어야 돼", "max"], ["이 차 메리트 있어?", "max"], ["엔카에서 사는 게 나을까", "retail"], ["고치는 데 얼마 들어", "repair"], ["수리비 얼마까지 나올까", "repair"], ["취득세 얼마야", "cost"], ["보증 돼?", "risk"],
    ["오늘 날씨 어때", null], ["안녕", null],
  ] as const) expect(intentOf(q), q).toBe(want);
  const i = input({ repairs: [battery] }), ctx = { input: i, result: judge(i), bias: null, facts: [] };
  expect(answer("얼마까지 써도 돼?", ctx)[0]).toBe("최대 911만원~939만원입니다. 안전하게 잡으면 911만원까지입니다. 여유 50만원을 뺀 값입니다.");
  expect(answer("오늘 날씨 어때", ctx)[0]).toMatch("모릅니다");
});

test("formOf fills defaults, keeps saved text and survives broken storage", () => {
  const l = car(), f = findings(l, d("배터리 방전, 뒷문 안에서 안 열림"));
  const plain = formOf(l, f);
  expect(plain).toMatchObject({ retail: ["", "", ""], tax: "4", transfer: "3", tow: { low: "2.5", high: "20" }, costs: { battery: { low: "8", high: "28" }, door: { low: "", high: "" } } });
  expect(formOf(l, f, { ...plain, retail: ["650", "720", ""], margin: "30" })).toEqual({ ...plain, retail: ["650", "720", ""], margin: "30" });
  // 기기에 남은 값이 깨져 있어도 화면이 죽지 않는다. 지금 공고에 없는 고장은 버린다
  for (const bad of [{ retail: 3, costs: null, tow: "x", tax: {} }, { retail: [null, {}], costs: { gone: { low: "9", high: "9" } } }]) expect(formOf(l, f, bad as never)).toEqual(plain);
  expect(inputOf(l, d("배터리 방전"), f, { ...plain, retail: ["650", "", "x"] }, null)).toMatchObject({ retail: [650 * man], taxRate: 0.04, repairs: [{ cost: null }, { cost: { low: 8 * man, high: 28 * man } }] });
});

test("nextStep tells what to do for each verdict", () => {
  const door = { label: "문", kind: "ask" as const, cost: null }, start = { label: "시동", kind: "inspect" as const, cost: null };
  const step = (x: Partial<Input>) => nextStep(input(x), judge(input(x)));
  expect(step({ repairs: [start] })).toMatch("정비사");
  expect(step({ repairs: [door] })).toMatch("예상 수리비");
  expect(step({})).toMatch("직접 본 뒤");
  expect(step({ predicted: 990 * man })).toMatch("다른 공매 차");
  expect(step({ predicted: 938 * man })).toMatch("범위를 좁히");
  expect(step({ predicted: null })).toMatch("낙찰 사례");
  expect(step({ retail: [] })).toBeNull();
});
