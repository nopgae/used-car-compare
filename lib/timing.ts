// 회수 시점: 같은 물건(물건관리번호)의 공매 회차를 개찰일 순서로 이어 붙여 "몇 번째 회차·며칠 만에 낙찰됐나"를 센다.
// 원본 round_no는 기관마다 매기는 방식이 달라(통산 회차 등) 쓰지 않는다.
import { features, fit, LOT_OR_SCRAP, predict, solve, type Fit, type Sale } from "./estimate.ts";
import { rng } from "./cluster.ts";

export type RoundRow = { item: string; status: string; minBid: number | null; at: string }; // at: "YYYY-MM-DD HH:MM:SS"
export type Chain = {
  item: string;
  rounds: number;          // 낙찰된 회차(1 = 첫 회차), 안 팔렸으면 지금까지 열린 회차 수
  days: number;            // 첫 회차 개찰일 → 낙찰(또는 마지막) 회차 개찰일
  sold: boolean;
  start: string;           // 첫 회차 개찰일
  firstMinBid: number | null;
  saleMinBid: number | null;
  cuts: number[];          // 유찰 뒤 다음 회차 최저입찰가 인하율(0.1 = 10% 인하)
  lastStatus: string;      // 낙찰(또는 마지막으로 열린) 회차의 상태코드
  lastAt: string;          // 그 회차 개찰일
};

const SOLD = "0010", FAILED = new Set(["0011", "0009"]); // 0009 수의계약가능: 유찰 뒤 단계라 안 팔린 회차로 본다
const DAY = 86400_000;
const time = (at: string) => Date.parse(`${at.replace(" ", "T")}Z`);

// rows는 물건별로 모여 있고 물건 안에서 개찰일·공매조건번호 순으로 정렬돼 있어야 한다.
// 실제로 열린 회차는 낙찰·유찰뿐이다. 취소(0012)는 낙찰 뒤 미리 잡혀 있던 회차가 취소된 것이 많아 회차로 세지 않지만,
// 유찰 다음 회차의 최저입찰가를 읽을 때는 미리 공고된 값이라 쓴다. 여러 번 낙찰된 물건(대금 미납 재공매 등)은 첫 낙찰까지만 본다.
export function chains(rows: RoundRow[]): Chain[] {
  const out: Chain[] = [];
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && rows[j].item === rows[i].item) j++;
    const all = rows.slice(i, j);
    i = j;
    const held = all.filter((r) => r.status === SOLD || FAILED.has(r.status));
    if (!held.length) continue;
    const sale = held.findIndex((r) => r.status === SOLD);
    const end = sale >= 0 ? sale : held.length - 1;
    const cuts: number[] = [];
    for (let k = 0; k < all.length - 1; k++) {
      const a = all[k], b = all[k + 1];
      if (FAILED.has(a.status) && a.minBid && b.minBid && (sale < 0 || time(a.at) < time(held[sale].at))) cuts.push(1 - b.minBid / a.minBid);
    }
    out.push({
      item: held[0].item, rounds: end + 1, days: Math.round((time(held[end].at) - time(held[0].at)) / DAY),
      sold: sale >= 0, start: held[0].at, firstMinBid: held[0].minBid, saleMinBid: sale >= 0 ? held[sale].minBid : null, cuts,
      lastStatus: held[end].status, lastAt: held[end].at,
    });
  }
  return out;
}

// 사건이 하나라도 있는 시점마다(오름차순) 그때까지 남아 있던 수(atRisk)와 사건별 건수. 점을 한 번만 훑는다.
function eventTimes<E extends string>(points: { t: number; event: E | null }[]) {
  const at = new Map<number, { all: number; n: Map<E, number> }>();
  for (const { t, event } of points) {
    let c = at.get(t);
    if (!c) at.set(t, (c = { all: 0, n: new Map() }));
    c.all++;
    if (event !== null) c.n.set(event, (c.n.get(event) ?? 0) + 1);
  }
  let left = points.length;
  return [...at].sort((a, b) => a[0] - b[0]).map(([t, { all, n }]) => { const atRisk = left; left -= all; return { t, atRisk, n }; }).filter((x) => x.n.size);
}

// 카플란-마이어: 아직 안 팔린 물건(중도 절단)도 "그때까지는 안 팔렸다"는 정보로 쓴다.
// grid의 각 t에 대해 "t 이하에서 낙찰됐을 누적 확률"을 돌려준다. 같은 t에서는 낙찰을 절단보다 먼저 센다.
export function cumulativeSold(points: { t: number; sold: boolean }[], grid: number[]): number[] {
  let surv = 1;
  const steps: [number, number][] = [];
  for (const { t, atRisk, n } of eventTimes(points.map((p) => ({ t: p.t, event: p.sold ? "sold" : null })))) {
    surv *= 1 - n.get("sold")! / atRisk;
    steps.push([t, 1 - surv]);
  }
  return grid.map((g) => steps.filter(([t]) => t <= g).at(-1)?.[1] ?? 0);
}

// 물건이 어떻게 끝났나. 안 팔린 물건 중 마지막 회차가 activeFrom(수집 끝 − 60일 등) 이후면 아직 진행 중(open, 중도 절단).
// 그보다 오래됐으면 공매가 끝난 것: 마지막 회차가 0009(수의계약가능)면 수의계약 단계로 넘어감(private), 아니면 더 열리지 않음(stopped:
// 거둬들임·취소·다른 번호로 재공고 등, 데이터로는 구분 못 함). 낙찰과 이 둘은 서로 경쟁하는 사건이다.
export type End = "sold" | "private" | "stopped" | "open";
export const END_EVENTS = ["sold", "private", "stopped"] as const;
export function endOf(c: Chain, activeFrom: string): End {
  if (c.sold) return "sold";
  if (c.lastAt >= activeFrom) return "open";
  return c.lastStatus === "0009" ? "private" : "stopped";
}

// 경쟁 위험 누적 발생률(Aalen-Johansen): 사건마다 "t 이하에서 그 사건으로 끝났을 확률". 아무 사건으로도 안 끝났을 확률 S를
// 같이 줄여 가므로, 공매가 끝난 물건을 '아직 안 팔림'으로 남겨 두는 카플란-마이어처럼 낙찰 비율을 부풀리지 않는다.
// event가 null이면 중도 절단. 같은 t에서는 사건을 절단보다 먼저 센다(cumulativeSold와 같은 규칙).
export function cumulativeIncidence<E extends string>(points: { t: number; event: E | null }[], grid: number[], events: readonly E[]): Record<E, number[]> {
  let surv = 1;
  const cif = Object.fromEntries(events.map((e) => [e, 0])) as Record<E, number>;
  const steps: [number, Record<E, number>][] = [];
  for (const { t, atRisk, n } of eventTimes(points)) {
    for (const e of events) cif[e] += (surv * (n.get(e) ?? 0)) / atRisk;
    surv *= 1 - [...n.values()].reduce((a, b) => a + b, 0) / atRisk;
    steps.push([t, { ...cif }]);
  }
  return Object.fromEntries(events.map((e) => [e, grid.map((g) => steps.filter(([t]) => t <= g).at(-1)?.[1][e] ?? 0)])) as Record<E, number[]>;
}

// /timing 화면과 scripts/timing-ci.ts가 같은 물건 집합·결말·재산유형 묶음을 쓰도록 한곳에 둔다.
export const TIMING_START = "2018-04-01"; // 수집 시작(2018-01) 전에 첫 회차가 있었던 물건을 빼려고 3개월 띄운다
export const ACTIVE_DAYS = 60;            // 마지막 회차가 수집 끝에서 이 안이면 '아직 진행 중'으로 본다
export const ROUND_GRID = [1, 2, 3, 4, 5, 6, 8, 10];
export function timingSet(rows: (RoundRow & { pt: string | null })[]) {
  const all = chains(rows);
  const cs = all.filter((c) => c.start >= TIMING_START);
  const dataEnd = rows.reduce((m, r) => (r.at > m ? r.at : m), "");
  const activeFrom = new Date(time(dataEnd) - ACTIVE_DAYS * DAY).toISOString().slice(0, 10);
  const ends = new Map(cs.map((c) => [c, endOf(c, activeFrom)]));
  const pt = new Map<string, string>();
  for (const r of rows) if (!pt.has(r.item)) pt.set(r.item, r.pt ?? "미상");
  const byType = new Map<string, Chain[]>();
  for (const c of cs) {
    const t = pt.get(c.item)!;
    if (!byType.has(t)) byType.set(t, []);
    byType.get(t)!.push(c);
  }
  const types = [...byType].filter(([, v]) => v.length >= 100).sort((a, b) => b[1].length - a[1].length); // 재산유형별(100개 이상)
  return { all, cs, ends, types };
}

// 낙찰과 '안 팔리고 공매가 끝남'(수의계약 단계·더 열리지 않음)을 경쟁 사건으로, 진행 중인 물건만 중도 절단으로 센다
export const endPoints = (cs: Chain[], ends: Map<Chain, End>, by: "rounds" | "days") =>
  cs.map((c) => { const e = ends.get(c)!; return { t: c[by], event: e === "open" ? null : e }; });
export const incidence = (cs: Chain[], ends: Map<Chain, End>, grid: number[], by: "rounds" | "days") =>
  cumulativeIncidence(endPoints(cs, ends, by), grid, END_EVENTS);

// 물건 단위 부트스트랩: 물건을 복원 추출로 같은 수만큼 다시 뽑아 stat을 reps번 계산하고, 값마다 2.5·97.5 백분위를 95% 구간으로 쓴다.
// 한 물건의 회차들은 함께 뽑히므로 회차끼리의 상관을 깨지 않는다. 시드가 같으면 같은 구간이 나온다.
export function bootstrap<T>(items: T[], stat: (sample: T[]) => number[], reps: number, seed: number): [number, number][] {
  const rand = rng(seed);
  const runs = Array.from({ length: reps }, () => stat(Array.from(items, () => items[Math.floor(rand() * items.length)])));
  return runs[0].map((_, k) => {
    const v = runs.map((r) => r[k]).sort((a, b) => a - b);
    return [v[Math.floor(0.025 * (reps - 1))], v[Math.ceil(0.975 * (reps - 1))]];
  });
}

// ── 1회차 낙찰 예측 ─────────────────────────────────────────────

export type ItemInfo = { g: string | null; y: number | null; km: number | null; sp: boolean | number; pt: string | null; name: string };
export type Priced = { c: Chain; ratio: number; age: number; km: number; pt: string };

// 첫 회차 최저입찰가 ÷ 추정 시세. 추정 시세는 첫 회차가 있는 해의 1월 1일 전 낙찰로만 학습한 모델로 계산한다(해마다 다시 학습)
// → 그 물건 공고 시점에 알 수 없던 가격이 섞이지 않는다. 특수 차량·여러 대 묶음·폐차 조건·계열/연식/주행거리 없는 물건·학습 30건 미만 계열은 뺀다.
export function priceAtFirstRound(cs: Chain[], info: Map<string, ItemInfo>, sales: { g: string; sale: Sale }[]): Priced[] {
  const fitsByYear = new Map<number, Map<string, Fit | null>>();
  const fitsFor = (year: number) => {
    if (!fitsByYear.has(year)) {
      const cut = new Date(Date.UTC(year, 0, 1)), byGroup = new Map<string, Sale[]>();
      for (const { g, sale } of sales) if (sale.soldAt < cut) byGroup.set(g, [...(byGroup.get(g) ?? []), sale]);
      fitsByYear.set(year, new Map([...byGroup].map(([g, s]) => [g, fit(s)])));
    }
    return fitsByYear.get(year)!;
  };
  return cs.flatMap((c) => {
    const r = info.get(c.item);
    if (!r || !c.firstMinBid || !r.g || r.sp || r.y === null || r.km === null || LOT_OR_SCRAP.test(r.name)) return [];
    const f = fitsFor(+c.start.slice(0, 4)).get(r.g);
    if (!f) return [];
    const at = new Date(time(c.start));
    return [{ c, ratio: c.firstMinBid / predict(f, r.y, r.km, at).price, age: features(r.y, r.km, at)[1], km: r.km, pt: r.pt ?? "" }];
  });
}

// 재산유형 더미의 기준은 불용품(대부분). 드문 유형도 기준에 합친다.
export const TYPES = ["압류재산", "기타일반재산", "파산자산", "공유재산", "국유재산"];
export const firstRoundX = (p: Priced) => [1, Math.log(p.ratio), p.age, Math.log(Math.max(p.km, 1_000)), ...TYPES.map((t) => (p.pt === t ? 1 : 0))];
export const soldAtFirst = (c: Chain) => (c.sold && c.rounds === 1 ? 1 : 0);

export const FIRST_ROUND_FEATURES = ["절편", "log(첫 최저입찰가÷추정 시세)", "차령(년)", "log(주행거리)", ...TYPES];

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);

// 로지스틱 회귀(뉴턴법 = 가중 최소제곱 반복). 각 반복은 √w로 늘린 행으로 solve(정규방정식)를 다시 푼다.
// 작은 릿지(λ)는 학습 기간에 한 번도 안 나온 재산유형처럼 열이 비었을 때도 풀리게 한다.
export function logistic(X: number[][], y: number[], lambda = 1e-3): number[] {
  let b = new Array(X[0].length).fill(0);
  for (let it = 0; it < 50; it++) {
    const Xw: number[][] = [], zw: number[] = [];
    X.forEach((x, i) => {
      const eta = dot(b, x), p = sigmoid(eta), w = Math.max(p * (1 - p), 1e-6), s = Math.sqrt(w);
      Xw.push(x.map((v) => v * s));
      zw.push((eta + (y[i] - p) / w) * s);
    });
    const next = solve(Xw, zw, lambda);
    const moved = Math.max(...next.map((v, i) => Math.abs(v - b[i])));
    b = next;
    if (moved < 1e-6) break;
  }
  return b;
}
export const predictProb = (b: number[], x: number[]) => sigmoid(dot(b, x));

// AUC: 낙찰된 물건과 유찰된 물건을 하나씩 뽑았을 때 낙찰된 쪽 확률이 더 높을 비율(동점은 절반). 0.5면 순서를 못 맞힘.
export function auc(p: number[], y: number[]): number {
  const idx = p.map((v, i) => [v, y[i]] as const).sort((a, b) => a[0] - b[0]);
  let rankSum = 0, pos = 0;
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j < idx.length && idx[j][0] === idx[i][0]) j++;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (idx[k][1]) { rankSum += avgRank; pos++; }
    i = j;
  }
  const neg = idx.length - pos;
  return pos && neg ? (rankSum - (pos * (pos + 1)) / 2) / (pos * neg) : NaN;
}

// 브라이어 점수: (예측 확률 - 실제 0/1)²의 평균. 낮을수록 좋다.
export const brier = (p: number[], y: number[]) => p.reduce((s, v, i) => s + (v - y[i]) ** 2, 0) / p.length;

// 보정표: 예측 확률 구간마다 평균 예측과 실제 비율. 둘이 비슷해야 "80%라고 하면 실제로 80%"다.
export function calibration(p: number[], y: number[], edges: number[]) {
  return edges.slice(0, -1).map((lo, k) => {
    const hi = edges[k + 1], last = k === edges.length - 2;
    const ids = p.map((_, i) => i).filter((i) => p[i] >= lo && (p[i] < hi || (last && p[i] <= hi)));
    const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);
    return { from: lo, to: hi, n: ids.length, predicted: mean(ids.map((i) => p[i])), actual: mean(ids.map((i) => y[i])) };
  });
}
