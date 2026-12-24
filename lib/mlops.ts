// 낙찰가 모델 운영의 계산 부분(파일·DB·시계 없음): 데이터 점검, 시간순 검증, 승격 검사, 드리프트. 파일을 다루는 쪽은 lib/registry.ts.
import type { Bid, GroupModel, Scored } from "./data.ts";
import { fit, LOT_OR_SCRAP, MIN_TRAIN, predict, type Sale } from "./estimate.ts";
import { errorOf, inBand } from "./score.ts";

// 기준값은 모두 여기 있다. 근거는 docs/MLOPS.md '기준값'(사용자가 정할 결정).
export const LIMITS = {
  data: {
    minRecentSales: 300, // 최근 90일에 학습에 쓸 수 있는 낙찰
    maxUsableDrop: 0.02, // 지금 버전보다 학습 건수가 줄어도 되는 비율
    maxMissing: { group: 0.3, year: 0.02, km: 0.08 }, // 최근 90일 낙찰의 빈 값 비율
    price: [50_000, 1_000_000_000], year: 1980, km: 2_000_000, // 벗어난 행이 하나라도 있으면 중단
    maxTwins: 0.001, // 번호만 다르고 물건명·연식·주행거리·가격·날짜가 같은 행의 비율
  },
  gate: { recentApe: 0.008, pooledApe: 0.004, coverage: 0.01, reach: 0.01 },
  drift: { psi: 0.2, minScored: 100, ape: 0.06, coverage: 0.72 },
};
export const SETTINGS = { formula: "계열별 log(낙찰가) ~ 차령 + log(주행거리) + 거래시점, 최소제곱", minTrain: MIN_TRAIN, windows: 4, windowMonths: 6 };

const DAY = 86400_000;
export const RECENT_DAYS = 90;
export type Usable = Sale & { id: string; name: string; group: string; property: string | null };
export type Fold = { trainBefore: string; groups: GroupModel[] };

const at = (opened: string) => new Date(`${opened.replace(" ", "T")}Z`);
export const day = (d: Date) => d.toISOString().slice(0, 10);
const round = (v: number, d = 4) => +v.toFixed(d);
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

// SALES_WHERE(lib/estimate.ts)와 같은 조건을 사이트용 JSON 행에 적용
export const usable = (bids: Bid[]): Usable[] =>
  bids.filter((b) => !b.special && b.group !== null && b.year !== null && b.km !== null && !LOT_OR_SCRAP.test(b.name))
    .map((b) => ({ id: b.id, name: b.name, group: b.group!, price: b.price, year: b.year!, km: b.km!, soldAt: at(b.opened), property: b.property }));

export type Check = { name: string; ok: boolean; value: number; limit: string };

// prev: 지금 쓰는 버전이 학습할 때의 건수. bids는 upsert만 해서 줄어들 수 없다(ADR 0001)
export function checkData(bids: Bid[], prev?: { rows: number; sales: number }): Check[] {
  const L = LIMITS.data, sales = usable(bids);
  const end = bids.reduce((m, b) => (b.opened > m ? b.opened : m), "");
  const recentFrom = at(end).getTime() - RECENT_DAYS * DAY;
  const recent = bids.filter((b) => at(b.opened).getTime() >= recentFrom);
  const outside = (bad: (s: Usable) => boolean) => sales.filter(bad).length;
  const dup = (keys: string[]) => keys.length - new Set(keys).size;
  const max = (name: string, value: number, limit: number): Check => ({ name, ok: value <= limit, value: round(value), limit: `≤ ${limit}` });
  const min = (name: string, value: number, limit: number): Check => ({ name, ok: value >= limit, value, limit: `≥ ${limit}` });
  return [
    min("낙찰 행 수", bids.length, prev?.rows ?? 1),
    min("학습에 쓸 낙찰 수", sales.length, Math.ceil((prev?.sales ?? 1) * (1 - L.maxUsableDrop))),
    min("최근 90일 학습용 낙찰 수", sales.filter((s) => s.soldAt.getTime() >= recentFrom).length, L.minRecentSales),
    ...(["group", "year", "km"] as const).map((k) =>
      max(`최근 90일 빈 값: ${{ group: "모델 계열", year: "연식", km: "주행거리" }[k]}`, recent.filter((b) => b[k] == null).length / (recent.length || 1), L.maxMissing[k])),
    // !(범위 안): NaN도 걸리게
    max("낙찰가 범위 밖", outside((s) => !(s.price >= L.price[0] && s.price <= L.price[1])), 0),
    max("연식 범위 밖", outside((s) => !(s.year >= L.year && s.year <= s.soldAt.getUTCFullYear() + 1)), 0),
    max("주행거리 범위 밖", outside((s) => !(s.km >= 0 && s.km <= L.km)), 0),
    max("같은 번호 중복", dup(bids.map((b) => b.id)), 0),
    max("내용이 같은 행 비율", dup(sales.map((s) => [s.name, s.year, s.km, s.price, day(s.soldAt)].join("|"))) / (sales.length || 1), L.maxTwins),
  ];
}

// 계열별 추정식. 사이트의 models.json과 같은 자릿수로 반올림해, 검증한 모델과 내보내는 모델이 같게 한다
export const trainGroups = (sales: Usable[]): GroupModel[] =>
  [...Map.groupBy(sales, (s) => s.group)].filter(([, s]) => s.length >= MIN_TRAIN)
    .map(([group, s]) => ({ group, ...fit(s)! }))
    .map(({ group, n, coef, sd }) => ({ group, n, coef: coef.map((c) => +c.toFixed(6)), sd: +sd.toFixed(4) }))
    .sort((a, b) => a.group.localeCompare(b.group, "ko"));

const monthsBefore = (d: Date, n: number) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() - n); return x; };
export const lastSale = (sales: Usable[]) => sales.reduce((m, s) => (s.soldAt > m ? s.soldAt : m), new Date(0));

// 창이 시작되는 시각(오래된 것부터). 창은 다음 창 시작 전까지, 마지막 창은 데이터 끝까지
export const cutoffs = (sales: Usable[]) =>
  Array.from({ length: SETTINGS.windows }, (_, i) => monthsBefore(lastSale(sales), SETTINGS.windowMonths * (SETTINGS.windows - i)).toISOString());
export const trainFolds = (sales: Usable[], at: string[]): Fold[] =>
  at.map((trainBefore) => ({ trainBefore, groups: trainGroups(sales.filter((s) => s.soldAt < new Date(trainBefore))) }));

export type Guess = { id: string; ape: number; bias: number; inBand: boolean };
export function guess(groups: GroupModel[], sales: Usable[]): Guess[] {
  const by = new Map(groups.map((g) => [g.group, g]));
  return sales.flatMap((s) => {
    const g = by.get(s.group);
    if (!g) return [];
    const p = predict(g, s.year, s.km, s.soldAt);
    return [{ id: s.id, ape: Math.abs(p.price - s.price) / s.price, bias: (p.price - s.price) / s.price, inBand: s.price >= p.low && s.price <= p.high }];
  });
}
export const guessFolds = (folds: Fold[], sales: Usable[]): Guess[][] =>
  folds.map((f, i) => guess(f.groups, sales.filter((s) => s.soldAt >= new Date(f.trainBefore) && (!folds[i + 1] || s.soldAt < new Date(folds[i + 1].trainBefore)))));

export type Score = { n: number; medianApe: number; bias: number; coverage: number };
export const score = (gs: Guess[]): Score | null => gs.length === 0 ? null : {
  n: gs.length, medianApe: round(median(gs.map((g) => g.ape))), bias: round(median(gs.map((g) => g.bias))), coverage: round(gs.filter((g) => g.inBand).length / gs.length),
};

export type Pair = { now: Score; next: Score };
export type Gate = { ok: boolean; reasons: string[]; windows: Pair[]; pooled: Pair | null };

// 승격 검사: 지금 버전의 창별 모델과, 같은 학습 마감일로 새로 학습한 창별 모델을 같은 낙찰 건으로 비교한다.
// 마감일이 같아야 '새 데이터를 더 봤다'가 아니라 '식·코드·데이터가 나빠졌다'만 잰다.
// recorded: 지금 버전의 card.json에 적힌 창별 성적. 끝난 창의 성적이 달라졌으면 채점에 쓸 지난 낙찰 기록이 바뀐 것이라 비교를 믿지 않는다.
export function gate(now: Guess[][], next: Guess[][], recorded: Score[]): Gate {
  const L = LIMITS.gate, reasons: string[] = [], both: [Guess[], Guess[]][] = now.map((a, i) => {
    const mine = new Map(next[i].map((g) => [g.id, g]));
    const common = a.filter((g) => mine.has(g.id));
    return [common, common.map((g) => mine.get(g.id)!)];
  });
  const pair = ([a, b]: [Guess[], Guess[]]): Pair | null => (a.length ? { now: score(a)!, next: score(b)! } : null);
  const windows = both.map(pair), pooled = pair([both.flatMap((b) => b[0]), both.flatMap((b) => b[1])]);
  const recent = windows.at(-1);
  if (!recent || !pooled) return { ok: false, reasons: ["비교할 낙찰이 없음"], windows: windows.filter((w) => w !== null), pooled };
  const pp = (v: number) => `${(v * 100).toFixed(2)}%p`;
  const worse = (label: string, by: number, limit: number) => { if (!(by <= limit)) reasons.push(`${label} ${pp(by)} 나빠짐(허용 ${pp(limit)})`); };
  worse("최근 창 오차 중앙값이", recent.next.medianApe - recent.now.medianApe, L.recentApe);
  worse("전체 창 오차 중앙값이", pooled.next.medianApe - pooled.now.medianApe, L.pooledApe);
  worse("80% 범위 적중률이 목표에서", Math.abs(pooled.next.coverage - 0.8) - Math.abs(pooled.now.coverage - 0.8), L.coverage);
  const total = now.flat().length;
  worse("예측할 수 있는 차가", (total - pooled.now.n) / total, L.reach);
  now.slice(0, -1).forEach((g, i) => {
    const before = recorded[i].medianApe, after = score(g)?.medianApe ?? NaN;
    if (!(Math.abs(after - before) <= L.recentApe)) reasons.push(`지난 낙찰 기록이 바뀐 듯함: 지금 버전의 창 ${i + 1} 오차가 ${before} → ${after}`);
  });
  return { ok: reasons.length === 0, reasons, windows: windows.filter((w) => w !== null), pooled };
}

// ── 드리프트 ────────────────────────────────────────────────
// PSI(두 분포가 얼마나 다른지, 0이면 같음). 빈 칸이 있어도 계산되게 칸마다 0.5를 더한다
export function psi(ref: number[], cur: number[]): number {
  const share = (xs: number[]) => { const n = xs.reduce((s, x) => s + x, 0) + xs.length / 2; return xs.map((x) => (x + 0.5) / n); };
  const a = share(ref), b = share(cur);
  return round(b.reduce((s, v, i) => s + (v - a[i]) * Math.log(v / a[i]), 0));
}
const ageOf = (s: Usable) => s.soldAt.getUTCFullYear() + s.soldAt.getUTCMonth() / 12 - s.year;
const QUANTILES = [0.2, 0.4, 0.6, 0.8];
function numeric(ref: Usable[], cur: Usable[], f: (s: Usable) => number) {
  const sorted = ref.map(f).sort((a, b) => a - b), edges = QUANTILES.map((q) => sorted[Math.floor(q * sorted.length)]);
  const count = (xs: Usable[]) => xs.reduce((c, s) => { c[edges.filter((e) => f(s) >= e).length]++; return c; }, [0, 0, 0, 0, 0]);
  return { psi: psi(count(ref), count(cur)), ref: round(median(ref.map(f)), 1), recent: round(median(cur.map(f)), 1) };
}
function property(ref: Usable[], cur: Usable[]) {
  const kinds = [...new Set([...ref, ...cur].map((s) => s.property ?? "없음"))].sort();
  const count = (xs: Usable[]) => kinds.map((k) => xs.filter((s) => (s.property ?? "없음") === k).length);
  const a = count(ref), b = count(cur), share = (c: number[], n: number) => Object.fromEntries(kinds.map((k, i) => [k, round(c[i] / n, 3)]));
  return { psi: psi(a, b), ref: share(a, ref.length), recent: share(b, cur.length) };
}
// 끝나는 날 앞 90일의 낙찰을 그 앞 1년과 비교. 학습 전체(2018~)와 비교하면 오래된 거래 때문에 늘 다르다고 나온다
function inputsAt(sales: Usable[], end: number) {
  const mid = end - RECENT_DAYS * DAY, inside = (a: number, b: number) => sales.filter((s) => s.soldAt.getTime() > a && s.soldAt.getTime() <= b);
  const ref = inside(mid - 365 * DAY, mid), cur = inside(mid, end);
  if (!ref.length || !cur.length) return null;
  return { from: day(new Date(mid)), to: day(new Date(end)), n: cur.length, nRef: ref.length, age: numeric(ref, cur, ageOf), km: numeric(ref, cur, (s) => s.km), property: property(ref, cur) };
}

// live: 마감 전에 남긴 예측 중 낙찰된 것(live.json scored). promoted: 지금 버전과 그 학습 마지막 낙찰 시각
export function drift(bids: Bid[], live: Scored[], promoted: { version: string; groups: GroupModel[]; trainedThrough: string; medianApe: number }) {
  const L = LIMITS.drift, sales = usable(bids), end = lastSale(sales).getTime(), alerts: string[] = [];
  const inputs = inputsAt(sales, end);
  if (inputs) for (const [k, label] of [["age", "차령"], ["km", "주행거리"], ["property", "재산 유형"]] as const)
    if (inputs[k].psi > L.psi) alerts.push(`${label} 분포가 달라짐: PSI ${inputs[k].psi} > ${L.psi}`);
  // 지난 8개 분기(90일)의 같은 값: 평소에 얼마나 흔들리는지. LIMITS의 근거
  const history = Array.from({ length: 8 }, (_, i) => end - (i + 1) * RECENT_DAYS * DAY).flatMap((e) => {
    const x = inputsAt(sales, e), rows = bids.filter((b) => { const t = at(b.opened).getTime(); return t > e - RECENT_DAYS * DAY && t <= e; });
    const missing = (k: "group" | "year" | "km") => round(rows.filter((b) => b[k] == null).length / rows.length, 3);
    return x ? [{ to: x.to, n: x.n, psi: { age: x.age.psi, km: x.km.psi, property: x.property.psi }, missing: { group: missing("group"), year: missing("year"), km: missing("km") } }] : [];
  });
  const judge = (label: string, s: Score | null) => {
    if (!s || s.n < L.minScored) return `${s?.n ?? 0}건뿐이라 판단 보류(${L.minScored}건부터)`;
    const bad = [
      ...(s.medianApe > promoted.medianApe + L.ape ? [`${label} 오차 중앙값 ${s.medianApe} > 검증 ${promoted.medianApe} + ${L.ape}`] : []),
      ...(s.coverage < L.coverage ? [`${label} 80% 범위 적중 ${s.coverage} < ${L.coverage}`] : []),
    ];
    alerts.push(...bad);
    return bad.length ? "기준을 넘음" : "기준 안";
  };
  const logged = score(live.map((r) => ({ id: r.id, ape: Math.abs(errorOf(r)), bias: errorOf(r), inBand: inBand(r) })));
  const after = score(guess(promoted.groups, sales.filter((s) => s.soldAt > new Date(promoted.trainedThrough))));
  return {
    dataEnd: day(new Date(end)), version: promoted.version, trainedThrough: promoted.trainedThrough, inputs, history,
    logged: { score: logged, judged: judge("마감 전 예측", logged) },
    afterTraining: { score: after, judged: judge(`${promoted.version} 학습 뒤 낙찰`, after) },
    alerts,
  };
}
