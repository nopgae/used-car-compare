// 공매 낙찰가 추정: 모델 계열마다 log(가격) = a + b·차령 + c·log(주행거리) + d·거래시점 을 최소제곱으로 맞춘다.

export type Sale = { price: number; year: number; km: number; soldAt: Date; minBid?: number | null };
export type Fit = { coef: number[]; sd: number; n: number };

export const MIN_TRAIN = 30;
const EPOCH = Date.UTC(2018, 0, 1);
const YEAR_MS = 365.25 * 86400_000;

// 여러 대 묶음(외 3대, /5대/, 총18대, 84대 ...)·폐차 조건 매각: 한 대 가격이 아니라 학습·예측에서 뺀다.
// 같은 문자열을 MySQL REGEXP(ICU)와 JS RegExp 양쪽에 쓴다: 백슬래시·작은따옴표를 넣지 말 것.
const LOT = "외 ?[0-9]+ ?(대|건)|(^|[^0-9])([2-9]|[1-9][0-9]+) ?대( |/|,|[)]|$)|폐차";
export const LOT_OR_SCRAP = new RegExp(LOT);

// 학습·추정에 쓰는 낙찰 건: 일반 차, 계열·연식·주행거리 있음, 여러 대 묶음·폐차 조건 매각 제외
export const SALES_WHERE = `status_cd = '0010' AND price_won IS NOT NULL AND NOT is_special
  AND model_group IS NOT NULL AND year IS NOT NULL AND mileage_km IS NOT NULL
  AND name NOT REGEXP '${LOT}'`;

export const yearsSinceEpoch = (d: Date) => (d.getTime() - EPOCH) / YEAR_MS;

export function features(year: number, km: number, soldAt: Date): number[] {
  const t = yearsSinceEpoch(soldAt);
  const age = Math.max(0, 2018 + t - year);
  return [1, age, Math.log(Math.max(km, 1_000)), t];
}

// 정규방정식 (XᵀX + λI)β = Xᵀy 를 가우스 소거로 푼다. λ는 열이 겹칠 때(예: 모두 같은 해 거래) 풀리게 하는 작은 값.
export function solve(X: number[][], y: number[], lambda = 1e-6): number[] {
  const k = X[0].length;
  const A = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k + 1 }, (_, j) =>
      j < k ? X.reduce((s, r) => s + r[i] * r[j], 0) + (i === j ? lambda : 0) : X.reduce((s, r, n) => s + r[i] * y[n], 0),
    ),
  );
  return gauss(A).map((r) => r[0]);
}

// 첨가행렬 [A | B] → A⁻¹B (B의 열 수만큼). 부분 피벗 가우스 소거.
export function gauss(A: number[][]): number[][] {
  const k = A.length, m = A[0].length;
  for (let c = 0; c < k; c++) {
    const p = A.reduce((best, r, i) => (i >= c && Math.abs(r[c]) > Math.abs(A[best][c]) ? i : best), c);
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let j = c; j < m; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map((r, i) => r.slice(k).map((v) => v / r[i]));
}

const basic = (s: Sale) => features(s.year, s.km, s.soldAt);

// 최저입찰가 변형: 공매 공고에 미리 나오는 최저입찰가를 설명변수로 더한다(낙찰가율 모델과 같은 구조).
// 최저입찰가가 있는 거래에만 쓴다.
export const withMinBid = (s: Sale) => [...basic(s), Math.log(s.minBid!)];

export function fit(sales: Sale[], feat: (s: Sale) => number[] = basic): Fit | null {
  if (sales.length < MIN_TRAIN) return null;
  const X = sales.map(feat);
  const y = sales.map((s) => Math.log(s.price));
  const coef = solve(X, y);
  const resid = X.map((x, i) => y[i] - dot(coef, x));
  const sd = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, sales.length - coef.length));
  return { coef, sd, n: sales.length };
}

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);

// 학습한 낙찰에 없는 연식(scripts/year-range.ts, docs/adr/0019): 두 해 이상 새 차나 더 오래된 차는 값을 내지 않고, 한 해 새 차나 사이가 빈 연식은 값에 알림을 붙인다.
// years가 없으면(이 규칙 전에 만든 models.json) 확인하지 못한 것이라 그대로 둔다.
export function yearCheck(m: { group: string; years?: number[] }, year: number): { ok: boolean; note: string | null } {
  if (!m.years?.length || m.years.includes(year)) return { ok: true, note: null };
  const lo = m.years[0], hi = m.years[m.years.length - 1], range = lo === hi ? `${lo}` : `${lo}~${hi}`;
  if (year < lo || year > hi + 1) return { ok: false, note: `${m.group} ${year}년식은 낙찰 기록이 없어 예상 낙찰가를 내지 않습니다. 계산에 쓴 기록은 ${range}년식입니다.` };
  return { ok: true, note: `${m.group} ${year}년식은 낙찰 기록이 없어 ${range}년식 기록으로 어림한 값입니다. 보통보다 더 많이 틀릴 수 있습니다.` };
}

// 점추정과 80% 구간(잔차가 로그정규라고 가정)
export const predict = (f: Fit, year: number, km: number, soldAt: Date) => predictX(f, features(year, km, soldAt));

export function predictX(f: Fit, x: number[]) {
  const mu = dot(f.coef, x);
  return { price: Math.exp(mu), low: Math.exp(mu - 1.2816 * f.sd), high: Math.exp(mu + 1.2816 * f.sd) };
}

// 낙찰가는 공고된 최저입찰가 아래일 수 없다(데이터에서도 0건): 예측과 구간을 최저입찰가로 받친다.
export function floorAt(p: { price: number; low: number; high: number }, minBid?: number | null) {
  if (!minBid) return p;
  return { price: Math.max(p.price, minBid), low: Math.max(p.low, minBid), high: Math.max(p.high, minBid) };
}

// 기존 car-price-estimator-demo 방식: 같은 모델, 연식 ±2년 평균
export function baseline(train: Sale[], year: number): number | null {
  const near = train.filter((s) => Math.abs(s.year - year) <= 2);
  return near.length ? near.reduce((s, x) => s + x.price, 0) / near.length : null;
}

// 비슷한 실제 낙찰: 같은 계열, 일반 차, 연식 ±1년, 주행거리 ±30%. bids가 최신순이라 최근 것부터(/estimate와 MCP가 같이 씀)
type SaleRow = { group: string | null; special: boolean; name: string; year: number | null; km: number | null };
export const similarSales = <B extends SaleRow>(bids: B[], group: string, year: number, km: number, limit = 10) =>
  bids.filter((b) => b.group === group && !b.special && !LOT_OR_SCRAP.test(b.name) && b.year !== null && b.km !== null
    && Math.abs(b.year - year) <= 1 && Math.abs(b.km - km) <= km * 0.3).slice(0, limit);
