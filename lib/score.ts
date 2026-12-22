import type { Scored } from "./data.ts";

// 실제 낙찰가 대비 오차. +면 실제보다 높게 예측
export const errorOf = (r: Scored) => (r.predicted - r.actual) / r.actual;
export const inBand = (r: Scored) => r.actual >= r.low && r.actual <= r.high;
const miss = (r: Scored) => Math.abs(errorOf(r));
export const RESULT_SORTS = {
  recent: { label: "최근 낙찰", by: (a: Scored, b: Scored) => b.opened.localeCompare(a.opened) },
  best: { label: "잘 맞힌 순", by: (a: Scored, b: Scored) => miss(a) - miss(b) },
  worst: { label: "많이 틀린 순", by: (a: Scored, b: Scored) => miss(b) - miss(a) },
  price: { label: "낙찰가 높은 순", by: (a: Scored, b: Scored) => b.actual - a.actual },
};
export type ResultSort = keyof typeof RESULT_SORTS;

// 마감 전에 남긴 예측과 실제 낙찰가 비교
export function scorecard(rows: Scored[]) {
  if (rows.length === 0) return null;
  const mid = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1], opened = rows.map((r) => r.opened.slice(0, 10)).sort();
  const ape = rows.map(miss).sort((a, b) => a - b);
  return {
    n: rows.length, from: opened[0], to: opened[opened.length - 1],
    bias: mid(rows.map(errorOf)), // +면 실제보다 비싸게 예측
    medianApe: ape[ape.length >> 1],
    within20: ape.filter((v) => v <= 0.2).length / rows.length,
    inBand: rows.filter(inBand).length / rows.length,
  };
}

// 도전자 모델(lib/pooled.ts)과 지금 모델: 둘 다 마감 전에 같은 때 예측한 회차만 짝지어 비교. 이 건수를 채우기 전에는 바꿀지 정하지 않는다.
export const SHADOW_TARGET = 300;
export function shadowScore(rows: Scored[]) {
  const both = rows.filter((r) => r.shadow !== undefined);
  if (!both.length) return null;
  const mid = (f: (r: Scored) => number) => both.map((r) => Math.abs(f(r) - r.actual) / r.actual).sort((a, b) => a - b)[both.length >> 1];
  return { n: both.length, now: mid((r) => r.predicted), shadow: mid((r) => r.shadow!) };
}
