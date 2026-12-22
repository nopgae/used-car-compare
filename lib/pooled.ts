// 도전자 모델: 모든 계열을 한 번에 맞추는 축소 회귀(부분 통합). 지금 모델(lib/estimate.ts)은 계열마다 따로 맞춰
// 표본이 적은 계열은 흔들리거나 예측을 못 하고, 2018년 거래와 지난달 거래를 똑같이 센다.
//   log(가격) = 공통 식(차령·주행거리·시점과 제곱·곱) + 계열별 차이(5개 계수, 0 쪽으로 당김)
//   - 최근 거래일수록 크게 센다(반감기 1년)   - 크게 벗어난 거래는 약하게 센다(Huber)
// 아래 값은 2022-12-16~2024-12-16 창에서만 골랐다(docs/CHALLENGER.md). 검증 창을 보고 고치지 말 것.
import { gauss, yearsSinceEpoch, type Sale } from "./estimate.ts";

export type GroupSale = Sale & { group: string };
export type Pooled = { common: number[]; groups: Map<string, number[]> };
const HALF_LIFE = 1, SHRINK_LEVEL = 0.1, SHRINK_SLOPE = 20, HUBER = 1, ROUNDS = 6;
const P = 7, Q = 5; // 공통 계수 수, 그중 앞 5개(1, 차령, km, 시점, 차령²)에 계열별 차이를 둔다

export function pooledX(year: number, km: number, soldAt: Date): number[] {
  const yrs = yearsSinceEpoch(soldAt);
  const a = (Math.max(0, 2018 + yrs - year) - 10) / 5, k = Math.log(Math.max(km, 1_000)) - 11.7, t = (yrs - 6) / 3;
  return [1, a, k, t, a * a, a * k, k * k];
}

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const zeros = (r: number, c: number) => Array.from({ length: r }, () => new Array<number>(c).fill(0));

type Row = { x: number[]; y: number; w0: number; w: number };

// 계열 블록을 하나씩 소거해 공통 7개만 푼다(슈어 보수): 계열이 100개여도 5×5와 7×7만 푼다.
function solveOnce(byGroup: Map<string, Row[]>): Pooled {
  const S = zeros(P, P + 1);
  for (let i = 0; i < P; i++) S[i][i] = 1e-3;
  const kept: { g: string; Dinv: number[][] }[] = [];
  for (const [g, rows] of byGroup) {
    const D = zeros(Q, Q + P + 1); // [계열 블록 | 계열×공통 | 계열×y]
    for (let i = 0; i < Q; i++) D[i][i] = i === 0 ? SHRINK_LEVEL : SHRINK_SLOPE;
    for (const { x, y, w } of rows) {
      for (let i = 0; i < P; i++) {
        const wx = w * x[i];
        for (let j = 0; j < P; j++) {
          S[i][j] += wx * x[j];
          if (i < Q) { D[i][Q + j] += wx * x[j]; if (j < Q) D[i][j] += wx * x[j]; }
        }
        S[i][P] += wx * y;
        if (i < Q) D[i][Q + P] += wx * y;
      }
    }
    const C = D.map((r) => r.slice(Q, Q + P));
    const Dinv = gauss(D); // D⁻¹[Cᵀ | y]
    for (let i = 0; i < P; i++) for (let j = 0; j <= P; j++) for (let q = 0; q < Q; q++) S[i][j] -= C[q][i] * Dinv[q][j];
    kept.push({ g, Dinv });
  }
  const common = gauss(S).map((r) => r[0]);
  return { common, groups: new Map(kept.map(({ g, Dinv }) => [g, Dinv.map((r) => r[P] - dot(r.slice(0, P), common))])) };
}

const logPrice = (m: Pooled, group: string, x: number[]) => dot(m.common, x) + dot(m.groups.get(group) ?? [], x);

export function fitPooled(sales: GroupSale[], at: Date): Pooled {
  const byGroup = new Map<string, Row[]>();
  for (const s of sales) {
    const w = 0.5 ** ((yearsSinceEpoch(at) - yearsSinceEpoch(s.soldAt)) / HALF_LIFE);
    const row = { x: pooledX(s.year, s.km, s.soldAt), y: Math.log(s.price), w0: w, w };
    const rows = byGroup.get(s.group);
    if (rows) rows.push(row); else byGroup.set(s.group, [row]);
  }
  let m = solveOnce(byGroup);
  for (let i = 1; i < ROUNDS; i++) {
    const resid = [...byGroup].flatMap(([g, rows]) => rows.map((r) => ({ r, abs: Math.abs(r.y - logPrice(m, g, r.x)) }))).sort((a, b) => a.abs - b.abs);
    const half = resid.reduce((s, { r }) => s + r.w0, 0) / 2;
    let cum = 0;
    const scale = 1.4826 * resid.find(({ r }) => (cum += r.w0) >= half)!.abs; // 가중 중앙값
    for (const { r, abs } of resid) r.w = r.w0 * Math.min(1, (HUBER * scale) / Math.max(abs, 1e-9));
    m = solveOnce(byGroup);
  }
  return m;
}

// 처음 보는 계열이면 null: 공통 식만으로는 경차와 대형차를 가르지 못한다.
export const predictPooled = (m: Pooled, group: string, year: number, km: number, soldAt: Date) =>
  (m.groups.has(group) ? Math.exp(logPrice(m, group, pooledX(year, km, soldAt))) : null);
