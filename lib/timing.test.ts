import { describe, expect, it } from "vitest";
import { chains, cumulativeSold, type RoundRow } from "./timing.ts";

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
