import { describe, expect, it } from "vitest";
import { RESULT_SORTS, scorecard } from "./score.ts";

const row = (predicted: number, actual: number) => ({ id: "", name: "", group: "", opened: "", predictedAt: "", predicted, actual, low: predicted * 0.7, high: predicted * 1.3,
  category: null, special: false, year: null, km: null, region: null, property: null, minBid: null, img: null });

describe("scorecard", () => {
  it("오차 중앙값·±20% 비율·80% 범위 적중률", () => {
    const s = scorecard([row(100, 100), row(100, 125), row(100, 200)])!;
    expect(s.n).toBe(3);
    expect(s.medianApe).toBeCloseTo(0.2);
    expect(s.within20).toBeCloseTo(2 / 3);
    expect(s.inBand).toBeCloseTo(2 / 3);
  });
  it("채점할 게 없으면 null", () => {
    expect(scorecard([])).toBeNull();
  });
});

it("results sort by size of the miss, whichever direction", () => {
  const rows = [row(150, 100), row(98, 100), row(80, 100)];
  const order = (k: "best" | "worst") => [...rows].sort(RESULT_SORTS[k].by).map((r) => r.predicted);
  expect(order("best")).toEqual([98, 80, 150]);
  expect(order("worst")).toEqual([150, 80, 98]);
});
