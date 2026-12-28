import { describe, expect, it } from "vitest";
import { biasNote, scorecard } from "./score.ts";

const row = (predicted: number, actual: number) => ({ id: "", name: "", group: "", opened: "", predictedAt: "", predicted, actual, low: predicted * 0.7, high: predicted * 1.3 });

describe("scorecard", () => {
  it("오차 중앙값·±20% 비율·80% 범위 적중률", () => {
    const s = scorecard([row(100, 100), row(100, 125), row(100, 200)])!;
    expect(s.n).toBe(3);
    expect(s.medianApe).toBeCloseTo(0.2);
    expect(s.within20).toBeCloseTo(2 / 3);
    expect(s.inBand).toBeCloseTo(2 / 3);
  });
  it("biasNote: 100건부터, 10% 이상 치우칠 때만, 방향과 기간을 적는다", () => {
    const rows = (n: number, actual: number) => Array.from({ length: n }, (_, i) => ({ ...row(115, actual), opened: `2026-12-${i % 2 ? "24" : "01"} 09:00` }));
    expect(biasNote(rows(99, 100))).toBeNull();
    expect(biasNote(rows(100, 110))).toBeNull();
    expect(biasNote(rows(100, 100))!.short).toBe("최근 실제보다 중앙값 15% 높게 나옴");
    expect(biasNote(rows(100, 100))!.full).toContain("100건(2026-12-01~2026-12-24 개찰)을 실제 낙찰가와 비교하니 중앙값으로 15% 높았습니다");
    expect(biasNote(rows(100, 230))!.full).toContain("50% 낮았습니다");
  });
  it("채점할 게 없으면 null", () => {
    expect(scorecard([])).toBeNull();
  });
});
