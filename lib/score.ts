import type { Scored } from "./data.ts";

// 실제 낙찰가 대비 오차. +면 실제보다 높게 예측
export const errorOf = (r: Scored) => (r.predicted - r.actual) / r.actual;
export const inBand = (r: Scored) => r.actual >= r.low && r.actual <= r.high;

// 마감 전에 남긴 예측과 실제 낙찰가 비교
export function scorecard(rows: Scored[]) {
  if (rows.length === 0) return null;
  const mid = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1], opened = rows.map((r) => r.opened.slice(0, 10)).sort();
  const ape = rows.map((r) => Math.abs(errorOf(r))).sort((a, b) => a - b);
  return {
    n: rows.length, from: opened[0], to: opened[opened.length - 1],
    bias: mid(rows.map(errorOf)), // +면 실제보다 비싸게 예측
    medianApe: ape[ape.length >> 1],
    within20: ape.filter((v) => v <= 0.2).length / rows.length,
    inBand: rows.filter(inBand).length / rows.length,
  };
}
