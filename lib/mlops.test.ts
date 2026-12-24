import { describe, expect, it } from "vitest";
import type { Bid, Scored } from "./data.ts";
import { checkData, cutoffs, drift, gate, guessFolds, lastSale, psi, score, trainFolds, trainGroups, usable, type Guess } from "./mlops.ts";
import { fakeBids } from "./mlops.fixture.ts";

const bids = fakeBids();
const failing = (rows: Bid[], prev?: { rows: number; sales: number }) => checkData(rows, prev).filter((c) => !c.ok).map((c) => c.name);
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

describe("gate", () => {
  const sales = usable(bids), now = guessFolds(trainFolds(sales, cutoffs(sales)), sales), recorded = now.map((g) => score(g)!);
  const change = (window: number, f: (g: Guess) => Guess) => now.map((gs, i) => (i === window ? gs.map(f) : gs));
  it("같은 모델은 통과", () => expect(gate(now, now, recorded)).toMatchObject({ ok: true, reasons: [] }));
  it("합산은 나아져도 최근 창이 나빠지면 거절", () => {
    const g = gate(now, now.map((gs, i) => gs.map((x) => ({ ...x, ape: i === 3 ? x.ape + 0.02 : x.ape / 2 }))), recorded);
    expect(g.pooled!.next.medianApe).toBeLessThan(g.pooled!.now.medianApe);
    expect(g.reasons).toEqual([expect.stringContaining("최근 창")]);
  });
  it("허용 폭 안이면 통과", () => expect(gate(now, change(3, (g) => ({ ...g, ape: g.ape + 0.005 })), recorded).ok).toBe(true));
  it("80% 범위가 틀어지거나 예측 못 하는 차가 늘면 거절", () => {
    expect(gate(now, now.map((gs) => gs.map((g) => ({ ...g, inBand: true }))), recorded).reasons).toEqual([expect.stringContaining("적중률")]);
    expect(gate(now, now.map((gs) => gs.filter((_, i) => i % 20)), recorded).reasons).toContainEqual(expect.stringContaining("예측할 수 있는 차"));
  });
  it("지난 창의 채점 자료가 바뀌었으면 거절", () => {
    const moved = change(0, (g) => ({ ...g, ape: g.ape + 0.1 }));
    expect(gate(moved, moved, recorded).reasons).toEqual([expect.stringContaining("지난 낙찰 기록")]);
  });
});

describe("드리프트(훈련: 일부러 바꾼 자료, 실제로 생긴 일이 아님)", () => {
  const promoted = (trainedThrough = lastSale(usable(bids)).toISOString()) => ({ version: "v1", groups: trainGroups(usable(bids)), trainedThrough, medianApe: 0.2 });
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
    expect(drift(bids, live(120, 50), promoted()).alerts).toHaveLength(2);
    expect(drift(bids, live(99, 50), promoted()).alerts).toEqual([]); // 건수가 모자라면 판단하지 않음
    const crashed = edit((b) => (b.opened > "2026-10-02" ? { price: b.price / 2 } : null));
    expect(drift(crashed, [], promoted("2026-10-02T00:00:00Z")).alerts).toEqual([expect.stringContaining("v1 학습 뒤 낙찰 오차"), expect.stringContaining("v1 학습 뒤 낙찰 80%")]);
  });
});
