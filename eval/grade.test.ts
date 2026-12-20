import { describe, expect, it } from "vitest";
import { found, numbersIn } from "./grade.ts";

describe("numbersIn·found", () => {
  it("한국어 금액·비율·대수 표기를 읽는다", () => {
    expect(numbersIn("**약 443만 원**(80% 범위 235만~835만 원), 1억 2,300만, 4,431,631원, 83.9~84.6%, 7대")).toEqual([
      { kind: "won", value: 4_430_000 }, { kind: "pct", value: 0.8 }, { kind: "won", value: 2_350_000 }, { kind: "won", value: 8_350_000 },
      { kind: "won", value: 123_000_000 }, { kind: "won", value: 4_431_631 }, { kind: "pct", value: 0.839 }, { kind: "pct", value: 0.846 }, { kind: "count", value: 7 },
    ]);
  });
  it("반올림은 허용하고 다른 값은 거른다", () => {
    expect(found({ label: "", kind: "won", value: 4_431_631 }, "약 443만 원")).toBe(true);
    expect(found({ label: "", kind: "won", value: 4_431_631 }, "약 400만 원")).toBe(false);
    expect(found({ label: "", kind: "pct", value: 0.843 }, "84%")).toBe(true);
    expect(found({ label: "", kind: "pct", value: 0.843 }, "85%")).toBe(false);
    expect(found({ label: "", kind: "count", value: 52 }, "52대")).toBe(true);
  });
});
