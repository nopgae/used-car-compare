import { describe, expect, it, test } from "vitest";
import { auc, bootstrap, brier, calibration, chains, cumulativeIncidence, cumulativeSold, endOf, logistic, predictProb, type RoundRow } from "./timing.ts";

const r = (item: string, status: string, minBid: number | null, day: number): RoundRow =>
  ({ item, status, minBid, at: `2025-01-${String(day).padStart(2, "0")} 11:00:00` });

describe("chains", () => {
  it("유찰 2번 뒤 낙찰: 3회차·14일, 인하율, 낙찰 뒤 취소 회차는 세지 않음", () => {
    const [c] = chains([r("A", "0011", 1000, 1), r("A", "0011", 900, 8), r("A", "0010", 800, 15), r("A", "0012", 700, 22)]);
    expect(c).toMatchObject({ rounds: 3, days: 14, sold: true, firstMinBid: 1000, saleMinBid: 800 });
    expect(c.cuts.map((x) => +x.toFixed(3))).toEqual([0.1, 0.111]);
  });
  it("안 팔린 물건은 열린 회차 수로 절단, 취소만 있는 물건은 뺌, 첫 낙찰까지만", () => {
    const cs = chains([
      r("B", "0011", 500, 1), r("B", "0011", 450, 8),
      r("C", "0012", 100, 1),
      r("D", "0010", 300, 1), r("D", "0010", 300, 20),
    ]);
    expect(cs.map((c) => [c.item, c.rounds, c.sold, c.days])).toEqual([["B", 2, false, 7], ["D", 1, true, 0]]);
  });
});

describe("cumulativeSold", () => {
  it("절단이 없으면 단순 누적 비율", () => {
    const pts = [1, 1, 2, 3].map((t) => ({ t, sold: true }));
    expect(cumulativeSold(pts, [1, 2, 3])).toEqual([0.5, 0.75, 1]);
  });
  it("절단된 건은 그 뒤 위험 집합에서 빠진다", () => {
    // 4건: t=1 낙찰, t=1 절단, t=2 낙찰, t=3 절단 → S(1)=3/4, S(2)=3/4·(1-1/2)
    const pts = [{ t: 1, sold: true }, { t: 1, sold: false }, { t: 2, sold: true }, { t: 3, sold: false }];
    const [a, b, c] = cumulativeSold(pts, [1, 2, 3]);
    expect(a).toBeCloseTo(0.25);
    expect(b).toBeCloseTo(1 - 0.375);
    expect(c).toBeCloseTo(1 - 0.375);
  });
});

describe("endOf", () => {
  it("낙찰 / 최근 회차면 진행 중 / 수의계약 단계에서 끝 / 그 밖에 끝", () => {
    const cs = chains([
      r("A", "0011", 1000, 1), r("A", "0010", 900, 8),
      r("B", "0011", 500, 1), r("B", "0011", 450, 20),
      r("C", "0011", 500, 1), r("C", "0009", 450, 8),
      r("D", "0011", 500, 1), r("D", "0012", 450, 8),
    ]);
    expect(cs.map((c) => [c.item, endOf(c, "2025-01-15")])).toEqual([["A", "sold"], ["B", "open"], ["C", "private"], ["D", "stopped"]]);
  });
});

describe("cumulativeIncidence", () => {
  it("경쟁 사건이 없으면 카플란-마이어와 같다", () => {
    const pts = [{ t: 1, sold: true }, { t: 1, sold: false }, { t: 2, sold: true }, { t: 3, sold: false }];
    const cif = cumulativeIncidence(pts.map((p) => ({ t: p.t, event: p.sold ? ("sold" as const) : null })), [1, 2, 3], ["sold"] as const);
    expect(cif.sold).toEqual(cumulativeSold(pts, [1, 2, 3]));
  });
  it("공매가 끝난 물건을 경쟁 사건으로 세면 절단으로 둘 때보다 낙찰 비율이 낮다", () => {
    // t=1 낙찰, t=1 종료, t=2 낙찰, t=3 절단 → 낙찰 1/4 + (1/2)(1/2) = 0.5, 종료 1/4. 종료를 절단으로 두면(카플란-마이어) 0.625
    const pts = [{ t: 1, event: "sold" as const }, { t: 1, event: "stopped" as const }, { t: 2, event: "sold" as const }, { t: 3, event: null }];
    const cif = cumulativeIncidence(pts, [1, 2, 3], ["sold", "stopped"] as const);
    expect(cif.sold.map((v) => +v.toFixed(4))).toEqual([0.25, 0.5, 0.5]);
    expect(cif.stopped.map((v) => +v.toFixed(4))).toEqual([0.25, 0.25, 0.25]);
    expect(cumulativeSold(pts.map((p) => ({ t: p.t, sold: p.event === "sold" })), [3])[0]).toBeCloseTo(0.625);
  });
});

describe("logistic", () => {
  it("규칙대로 만든 확률의 계수를 되찾는다", () => {
    // 결정적인 표본: x마다 실제 확률 p(x)=σ(1-2x)에 맞게 0/1을 비율대로 배치
    const X: number[][] = [], y: number[] = [];
    for (let k = -10; k <= 10; k++) {
      const x = k / 5, p = 1 / (1 + Math.exp(-(1 - 2 * x)));
      for (let i = 0; i < 200; i++) { X.push([1, x]); y.push(i < Math.round(p * 200) ? 1 : 0); }
    }
    const b = logistic(X, y, 1e-9);
    expect(b[0]).toBeCloseTo(1, 1);
    expect(b[1]).toBeCloseTo(-2, 1);
    expect(predictProb(b, [1, 0.5])).toBeCloseTo(0.5, 1);
  });
});

describe("auc / brier / calibration", () => {
  it("완전히 맞히면 AUC 1, 거꾸로면 0, 동점은 0.5", () => {
    expect(auc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1])).toBe(1);
    expect(auc([0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1])).toBe(0);
    expect(auc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1])).toBe(0.5);
  });
  it("브라이어 점수와 구간별 평균 예측·실제 비율", () => {
    expect(brier([1, 0, 0.5], [1, 0, 1])).toBeCloseTo(0.25 / 3);
    const c = calibration([0.1, 0.2, 0.9, 1], [0, 1, 1, 1], [0, 0.5, 1]);
    expect(c).toEqual([
      { from: 0, to: 0.5, n: 2, predicted: expect.closeTo(0.15), actual: 0.5 },
      { from: 0.5, to: 1, n: 2, predicted: expect.closeTo(0.95), actual: 1 },
    ]);
  });
});

test("bootstrap interval covers the point estimate and narrows with more items", () => {
  type P = { t: number; event: "sold" | "stopped" | null };
  const base: P[] = [
    { t: 1, event: "sold" }, { t: 1, event: "sold" }, { t: 1, event: "sold" }, { t: 2, event: "sold" }, { t: 2, event: "stopped" },
    { t: 3, event: "sold" }, { t: 3, event: null }, { t: 1, event: "stopped" }, { t: 2, event: "sold" }, { t: 4, event: null },
  ];
  const stat = (s: P[]) => cumulativeIncidence(s, [1, 3], ["sold", "stopped"] as const).sold;
  const width = (ci: [number, number][]) => ci[1][1] - ci[1][0];
  const small = bootstrap(base, stat, 300, 1);
  const big = bootstrap(Array.from({ length: 20 }, () => base).flat(), stat, 300, 1);
  stat(base).forEach((v, i) => {
    expect(small[i][0]).toBeLessThanOrEqual(v);
    expect(small[i][1]).toBeGreaterThanOrEqual(v);
    expect(big[i][0]).toBeLessThanOrEqual(v);
    expect(big[i][1]).toBeGreaterThanOrEqual(v);
  });
  expect(width(big)).toBeLessThan(width(small) / 2);
  expect(bootstrap(base, stat, 300, 1)).toEqual(small); // 시드 고정이면 같은 구간
});
