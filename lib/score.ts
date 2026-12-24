import type { Scored } from "./data.ts";

// 실제 낙찰가 대비 오차. +면 실제보다 높게 예측
export const errorOf = (r: Scored) => (r.predicted - r.actual) / r.actual;
export const inBand = (r: Scored) => r.actual >= r.low && r.actual <= r.high;

// 마감 전에 남긴 예측과 실제 낙찰가 비교
export function scorecard(rows: Scored[]) {
  if (rows.length === 0) return null;
  const mid = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1], opened = rows.map((r) => r.opened.slice(0, 10)).sort();
  const ape = rows.map((r) => Math.abs(r.predicted - r.actual) / r.actual).sort((a, b) => a - b);
  return {
    n: rows.length, from: opened[0], to: opened[opened.length - 1],
    bias: mid(rows.map((r) => (r.predicted - r.actual) / r.actual)), // +면 실제보다 비싸게 예측
    medianApe: ape[ape.length >> 1],
    within20: ape.filter((v) => v <= 0.2).length / rows.length,
    inBand: rows.filter((r) => r.actual >= r.low && r.actual <= r.high).length / rows.length,
  };
}

// 예상가 옆에 붙일 안내. 건수가 적거나 치우침이 작으면 붙이지 않는다.
// shortcut: 100건·10%는 눈으로 정한 값이다. 모델 운영의 드리프트 기준(lib/mlops.ts)이 main에 들어오면 그것과 맞출 것.
export function biasNote(rows: Scored[]) {
  const s = scorecard(rows);
  if (!s || s.n < 100 || Math.abs(s.bias) < 0.1) return null;
  const side = s.bias > 0 ? "높" : "낮", pct = Math.round(Math.abs(s.bias) * 100);
  return {
    short: `최근 실제보다 중앙값 ${pct}% ${side}게 나옴`,
    full: `마감 전에 남긴 예상가 ${s.n.toLocaleString()}건(${s.from}~${s.to} 개찰)을 실제 낙찰가와 비교하니 중앙값으로 ${pct}% ${side}았습니다. 예상가에는 이 차이를 반영하지 않았습니다.`,
  };
}
