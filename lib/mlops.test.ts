import { describe, expect, it } from "vitest";
import type { Bid, Scored } from "./data.ts";
import { biasNote, checkData, cutoffs, drift, gate, guess, guessFolds, lastSale, LIMITS, psi, score, trainFolds, trainGroups, usable, withYears, type Usable } from "./mlops.ts";
import { fakeBids } from "./mlops.fixture.ts";

const bids = fakeBids();
const failing = (rows: Bid[], prev?: { rows: number; sales: number }) => checkData(rows, "2026-12-24T00:00:00Z", prev).filter((c) => !c.ok).map((c) => c.name);
const edit = (f: (b: Bid, i: number) => Partial<Bid> | null) => bids.map((b, i) => ({ ...b, ...f(b, i) }));
const RECENT = "2026-10-15";

describe("checkData: 기준마다 걸리는 경우", () => {
  it("정상 데이터는 모두 통과", () => expect(failing(bids)).toEqual([]));
  it("행이 지금 버전보다 줄어듦", () => expect(failing(bids, { rows: bids.length + 1, sales: 1 })).toEqual(["낙찰 행 수"]));
  it("학습용 낙찰이 2% 넘게 줄어듦", () => {
    expect(failing(bids, { rows: 1, sales: Math.floor(bids.length * 1.01) })).toEqual([]);
    expect(failing(bids, { rows: 1, sales: Math.floor(bids.length * 1.03) })).toEqual(["학습에 쓸 낙찰 수"]);
  });
  it("최근 수집이 비어 있음", () => expect(failing(bids.filter((b, i) => b.opened < RECENT || i % 10 === 0))).toEqual(["최근 90일 학습용 낙찰 수"]));
  it("최근 90일의 빈 값", () => {
    expect(failing(edit((b, i) => (b.opened > RECENT && i % 2 ? { group: null } : null)))).toContain("최근 90일 빈 값: 모델 계열");
    expect(failing(edit((b, i) => (b.opened > RECENT && i % 20 === 0 ? { year: null } : null)))).toEqual(["최근 90일 빈 값: 연식"]);
    expect(failing(edit((b, i) => (b.opened > RECENT && i % 7 === 0 ? { km: null } : null)))).toEqual(["최근 90일 빈 값: 주행거리"]);
  });
  it("가격·연식·주행거리 범위(만원 단위로 들어온 값, NaN 포함)", () => {
    const one = (change: Partial<Bid>) => failing(edit((_, i) => (i === 5 ? change : null)));
    expect(one({ price: 370 })).toEqual(["낙찰가 범위 밖"]);
    expect(one({ price: NaN })).toEqual(["낙찰가 범위 밖"]);
    expect(one({ year: 2099 })).toEqual(["연식 범위 밖"]);
    expect(one({ km: -1 })).toEqual(["주행거리 범위 밖"]);
  });
  it("같은 번호, 번호만 다른 같은 행", () => {
    expect(failing([...bids, bids[0]])).toEqual(["같은 번호 중복"]);
    expect(failing([...bids, ...bids.slice(0, 50).map((b) => ({ ...b, id: `x${b.id}` }))])).toEqual(["내용이 같은 행 비율"]);
  });
});

it("내보낸 시각보다 늦은 개찰, 날짜가 아닌 값(개찰은 한국 시각, 내보낸 시각은 UTC)", () => {
  const late = (opened: string) => failing([...bids, { ...bids[0], id: "late", opened }]);
  expect(late("2026-12-24 08:59")).toEqual([]);
  for (const opened of ["2026-12-24 09:01", "2027-02-15 10:00"]) expect(late(opened)).toContainEqual(expect.stringContaining("내보낸 시각"));
  expect(late("날짜없음")).toContainEqual(expect.stringContaining("내보낸 시각"));
});

it("usable: 특수차, 여러 대 묶음, 빈 값이 있는 낙찰은 학습에서 뺀다", () => {
  const b = bids[0];
  expect(usable([b, { ...b, special: true }, { ...b, name: "모닝 외 3대" }, { ...b, name: "[폐차조건부] 모닝" }, { ...b, group: null }, { ...b, year: null }, { ...b, km: null }])).toHaveLength(1);
});

describe("시간순 검증을 손으로 계산한 값과 비교", () => {
  // 한 계열, 연식 = 거래한 해(차령 0~1년), 주행거리 1만 km. 마감 전 60건은 모두 1,000만원이라 예측도 1,000만원이다.
  const sale = (id: string, date: string, price: number): Usable => ({ id, name: "차", group: "차", price, year: Number(date.slice(0, 4)), km: 10_000, soldAt: new Date(`${date}T00:00:00Z`), property: null });
  const before = Array.from({ length: 60 }, (_, i) => sale(`a${i}`, `202${3 + (i % 2)}-0${1 + (i % 9)}-15`, 1e7));
  const CUT1 = "2025-01-01T00:00:00.000Z", CUT2 = "2025-07-01T00:00:00.000Z";
  // 창 1의 실제 가격: 1,000만원으로 맞히면 오차 100%, 20%, 50% / 치우침 +100%, -20%, -50%
  const first = [sale("b1", "2025-01-01", 5e6), sale("b2", "2025-03-01", 1.25e7), sale("b3", "2025-06-30", 2e7)];
  const later = Array.from({ length: 60 }, (_, i) => sale(`c${i}`, "2025-08-01", 9e7));
  const sales = [...before, ...first, ...later];

  it("마감 전 낙찰로만 학습하고 창 안의 낙찰만 채점하며, 오차는 실제 가격으로 나눈다", () => {
    const folds = trainFolds(sales, [CUT1, CUT2]);
    expect(folds.map((f) => f.groups[0].n)).toEqual([60, 63]);
    const [w1, w2] = guessFolds(folds, sales);
    expect(w1.map((g) => g.id)).toEqual(["b1", "b2", "b3"]); // 마감 시각의 낙찰은 채점 쪽
    expect(w1.map((g) => +g.ape.toFixed(3))).toEqual([1, 0.2, 0.5]);
    expect(w1.map((g) => +g.bias.toFixed(3))).toEqual([1, -0.2, -0.5]);
    expect(score(w1)).toMatchObject({ n: 3, medianApe: 0.5, bias: -0.2 });
    expect(w2.map((g) => g.id)).toEqual(later.map((s) => s.id));
  });
  it("80% 범위는 아래와 위를 모두 본다", () => {
    const groups = [{ group: "차", n: 30, coef: [Math.log(1e7), 0, 0, 0], sd: 0.1 }]; // 범위 = 1,000만원 × e^±0.128 = 880만~1,137만원
    const prices = [8.7e6, 8.9e6, 1.13e7, 1.15e7];
    expect(guess(groups, prices.map((p, i) => sale(`${i}`, "2025-02-01", p))).map((g) => g.inBand)).toEqual([false, true, true, false]);
  });
  it("창 네 개는 마지막 낙찰에서 6개월씩 거슬러 간다", () =>
    expect(cutoffs(sales).map((c) => c.slice(0, 10))).toEqual(["2023-08-01", "2024-02-01", "2024-08-01", "2025-02-01"]));
});

describe("gate", () => {
  // 지금 버전: 11-20까지 학습. 그 뒤 새 낙찰은 약 126건
  const known = usable(bids.filter((b) => b.opened < "2026-11-20")), exam = guessFolds(trainFolds(known, cutoffs(known)), known);
  const live = { groups: trainGroups(known), through: lastSale(known).toISOString(), windows: cutoffs(known).map((trainBefore, i) => ({ trainBefore, ...score(exam[i])! })), pooled: score(exam.flat())! };
  const judge = (rows: Bid[], change: Partial<typeof live> = {}) => gate({ ...live, ...change }, usable(rows));
  const priced = (hit: (b: Bid) => boolean, by: number) => edit((b) => (hit(b) ? { price: b.price * by } : null));
  const only = (label: string) => [expect.stringContaining(label)];

  it("같은 식과 데이터면 적힌 점수가 그대로 나와 통과", () => {
    const g = judge(bids);
    expect(g).toMatchObject({ ok: true, reasons: [], pooled: live.pooled });
    expect(g.windows).toEqual(live.windows.map(({ trainBefore: _, ...s }) => s));
    expect(g.fresh!.n).toBeGreaterThan(LIMITS.drift.minScored);
  });
  it("점수마다 정한 폭 바로 안은 통과, 바로 밖은 거절", () => {
    const last = live.windows[3], recent = (by: number) => judge(bids, { windows: [...live.windows.slice(0, 3), { ...last, medianApe: last.medianApe - by }] });
    expect(recent(0.0079).ok).toBe(true);
    expect(recent(0.0082).reasons).toEqual(only("최근 창"));
    const pooled = (c: Partial<typeof live.pooled>) => judge(bids, { pooled: { ...live.pooled, ...c } });
    expect(pooled({ medianApe: live.pooled.medianApe - 0.0039 }).ok).toBe(true);
    expect(pooled({ medianApe: live.pooled.medianApe - 0.0042 }).reasons).toEqual(only("전체 창"));
    expect(pooled({ n: Math.round(live.pooled.n * 1.009) }).ok).toBe(true);
    expect(pooled({ n: Math.round(live.pooled.n * 1.02) }).reasons).toEqual(only("예측할 수 있는 차"));
  });
  it("80% 범위 적중률이 80%에서 멀어지면 거절", () => {
    const noisy = edit((b, i) => (b.opened > "2024-11-20" ? { price: Math.round(b.price * (i % 2 ? 1.1 : 1 / 1.1)) } : null)); // 적중률이 1.6%p 나빠지는 정도
    expect(judge(noisy).reasons).toContainEqual(expect.stringContaining("적중률"));
  });
  it("숫자가 아닌 점수나 빈 창은 통과시키지 않는다", () => {
    expect(judge(bids, { windows: live.windows.map((w) => ({ ...w, medianApe: NaN })) }).reasons).toContainEqual(expect.stringContaining("최근 창"));
    expect(judge(bids, { pooled: { n: NaN, medianApe: NaN, bias: NaN, coverage: NaN } }).reasons).toHaveLength(3);
    expect(judge(bids.filter((b) => b.opened < "2026-05-20" || b.opened > "2026-11-20")).reasons).toContainEqual(expect.stringContaining("NaN"));
    expect(judge([]).ok).toBe(false);
  });
  it("[훈련] 최근 창의 가격만 3배, 2배, 절반으로 틀어져도 거절", () => {
    for (const by of [3, 2, 0.5]) expect(judge(priced((b) => b.opened > "2026-07-01" && b.opened < "2026-11-20", by)).reasons, `${by}배`).toContainEqual(expect.stringContaining("최근 창"));
  });
  it("[훈련] 모든 가격이 2배면 점수는 그대로지만 기록이 바뀐 것으로 거절", () => {
    const g = judge(priced(() => true, 2));
    expect(g.pooled!.medianApe).toBeCloseTo(live.pooled.medianApe, 3);
    expect(g.reasons).toHaveLength(4);
    expect(g.reasons[0]).toContain("이미 학습한 낙찰");
  });
  it("[훈련] 새로 들어온 낙찰만 틀어지면 거절, 100건이 안 되면 판단하지 않는다", () => {
    const broken = priced((b) => b.opened >= "2026-11-20", 1.3); // 오차가 8%p 나빠지는 정도
    expect(judge(broken).reasons).toEqual(only("새로 들어온 낙찰"));
    expect(judge(broken.filter((b) => b.opened < "2026-12-05")).ok).toBe(true);
  });
});

describe("드리프트(훈련: 일부러 바꾼 자료, 실제로 생긴 일이 아님)", () => {
  const promoted = (trainedThrough = lastSale(usable(bids)).toISOString()) => ({ version: "v1", groups: trainGroups(usable(bids)), trainedThrough, medianApe: 0.2, windowBias: [0, 0, 0, 0.01] });
  const live = (n: number, actual: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, predicted: 100, low: 80, high: 125, actual }) as Scored);
  it("PSI는 같은 분포면 0", () => { expect(psi([50, 30, 20], [50, 30, 20])).toBe(0); expect(psi([90, 10], [10, 90])).toBeGreaterThan(1); });
  it("바뀐 게 없으면 경고 없음, 학습 뒤 낙찰이 없으면 판단 보류", () => {
    const r = drift(bids, live(120, 105), promoted());
    expect(r.alerts).toEqual([]);
    expect(r.afterTraining).toEqual({ score: null, judged: "0건뿐이라 판단 보류(100건부터)" });
  });
  it("[훈련] 최근 차가 오래되고 많이 달리고 재산 유형이 바뀌면 세 가지 모두 경고", () => {
    const r = drift(edit((b) => (b.opened > "2026-10-02" ? { year: b.year! - 6, km: b.km! * 3, property: "압류재산" } : null)), [], promoted());
    expect(r.alerts.map((a) => a.split(" 분포")[0])).toEqual(["차령", "주행거리", "재산 유형"]);
  });
  it("[훈련] 낙찰가가 갑자기 반으로 떨어지면 오차와 범위 적중 경고", () => {
    expect(drift(bids, live(120, 50), promoted()).alerts).toEqual(["오차", "치우침", "80%"].map((k) => expect.stringContaining(`마감 전 예측 ${k}`)));
    expect(drift(bids, live(99, 50), promoted()).alerts).toEqual([]); // 건수가 모자라면 판단하지 않음
    const crashed = edit((b) => (b.opened > "2026-10-02" ? { price: b.price / 2 } : null));
    expect(drift(crashed, [], promoted("2026-10-02T00:00:00Z")).alerts).toEqual(["오차", "치우침", "80%"].map((k) => expect.stringContaining(`v1 학습 뒤 낙찰 ${k}`)));
  });
  it("[훈련] 치우침은 비싸게든 싸게든 12%를 넘으면 경고", () => {
    const bias = (actual: number) => drift(bids, live(120, actual), promoted()).alerts;
    expect(bias(90)).toEqual([]);
    expect(bias(115)).toEqual([expect.stringContaining("치우침 -0.1304")]);
    expect(bias(88)).toEqual([expect.stringContaining("치우침 0.1364")]);
    expect(drift(bids, [], { ...promoted(), windowBias: [0, 0, 0, 0.137] }).alerts).toEqual([expect.stringContaining("최근 검증 창 치우침 0.137")]);
  });
  it("차령은 연 단위로 센다", () => expect(Number.isInteger(drift(bids, [], promoted()).inputs!.age.recent)).toBe(true));
});

it("biasNote: 100건부터, 드리프트 기준을 넘게 치우칠 때만, 방향과 기간을 적는다", () => {
  const rows = (n: number, actual: number) => Array.from({ length: n }, (_, i) => ({ id: "", name: "", group: "", predictedAt: "", predicted: 115, low: 80, high: 150, actual, opened: `2026-12-${i % 2 ? "24" : "01"} 09:00` })) as Scored[];
  expect(biasNote(rows(99, 100))).toBeNull();
  expect(biasNote(rows(100, 103))).toBeNull();
  expect(biasNote(rows(100, 100))!.short).toBe("최근 실제보다 중앙값 15% 높게 나옴");
  expect(biasNote(rows(100, 100))!.full).toContain("100건(2026-12-01~2026-12-24 개찰)을 실제 낙찰가와 비교하니 중앙값으로 15% 높았습니다");
  expect(biasNote(rows(100, 230))!.full).toContain("50% 낮았습니다");
});

it("withYears: 학습에 쓴 날까지의 낙찰에 있는 연식만 붙이고 계수는 그대로 둔다", () => {
  const sales = usable(bids), groups = trainGroups(sales), g = groups[0], mine = sales.filter((s) => s.group === g.group);
  const through = mine.map((s) => s.soldAt.toISOString()).sort()[mine.length >> 1];
  const { years, ...rest } = withYears(groups, sales, through)[0];
  expect(rest).toEqual(g);
  expect(years).toEqual([...new Set(mine.filter((s) => s.soldAt.toISOString() <= through).map((s) => s.year))].sort((a, b) => a - b));
});
