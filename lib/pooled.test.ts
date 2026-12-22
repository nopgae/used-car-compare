import { expect, test } from "vitest";
import { fit, predict } from "./estimate";
import { fitPooled, predictPooled, type GroupSale } from "./pooled";
import { shadowScore } from "./score";
import type { Scored } from "./data";

const AT = new Date("2026-06-01T00:00:00Z");
// 정답을 아는 가짜 거래: 계열마다 기본값만 다르고 1년에 12%씩, 주행거리가 늘수록 싸진다
const truth = (base: number, year: number, km: number, at: Date) => base * Math.exp(-0.12 * (at.getUTCFullYear() + at.getUTCMonth() / 12 - year) - 0.2 * Math.log(km / 100_000));
const make = (group: string, base: number, n: number, k = 1): GroupSale[] => Array.from({ length: n }, (_, i) => {
  const soldAt = new Date(Date.UTC(2023 + (i % 3), (i * 5) % 12, 3)), year = 2010 + (i * 7) % 11, km = 50_000 + ((i * 37_000) % 170_000);
  return { group, year, km, soldAt, price: truth(base, year, km, soldAt) * k * Math.exp(0.1 * Math.sin(i * 2.4)) }; // ±10% 잡음
});
const big = make("큰계열", 4e7, 200), small = make("작은계열", 1e7, 6);
const err = (p: number | null, t: number) => Math.abs(p! - t) / t;

test("groups with only a few sales borrow the common age and mileage effects", () => {
  const m = fitPooled([...big, ...small], AT), t = truth(1e7, 2012, 150_000, AT);
  expect(fit(small)).toBeNull(); // 지금 모델은 30건 미만이면 예측하지 않는다
  expect(err(predictPooled(m, "작은계열", 2012, 150_000, AT), t)).toBeLessThan(0.08);
  expect(predictPooled(m, "처음보는계열", 2012, 150_000, AT)).toBeNull();
});

test("a few wildly wrong prices barely move the prediction", () => {
  const dirty = big.map((s, i) => (i % 12 === 0 ? { ...s, price: s.price * 20 } : s)), t = truth(4e7, 2015, 100_000, AT);
  expect(err(predictPooled(fitPooled(dirty, AT), "큰계열", 2015, 100_000, AT), t)).toBeLessThan(0.1);
  expect(err(predict(fit(dirty)!, 2015, 100_000, AT).price, t)).toBeGreaterThan(0.15);
});

test("recent sales count more, so a market-wide drop is followed", () => {
  const recent = make("큰계열", 4e7, 40, 0.8).map((s) => { const soldAt = new Date("2026-04-15T00:00:00Z"); return { ...s, soldAt, price: truth(4e7, s.year, s.km, soldAt) * 0.8 }; });
  const all = [...big, ...recent], t = truth(4e7, 2015, 100_000, AT) * 0.8;
  expect(err(predictPooled(fitPooled(all, AT), "큰계열", 2015, 100_000, AT), t)).toBeLessThan(err(predict(fit(all)!, 2015, 100_000, AT).price, t));
});

test("shadowScore compares only sales both models predicted", () => {
  const r = (predicted: number, actual: number, shadow?: number): Scored => ({ id: "a", name: "", group: "", opened: "", predicted, low: 0, high: 0, actual, predictedAt: "",
    category: null, special: false, year: null, km: null, region: null, property: null, minBid: null, img: null, ...(shadow && { shadow }) });
  expect(shadowScore([r(100, 100)])).toBeNull();
  expect(shadowScore([r(120, 100, 110), r(500, 100)])).toEqual({ n: 1, now: 0.2, shadow: 0.1 });
});
