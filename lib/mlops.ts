// 낙찰가 모델 운영의 계산 부분(파일·DB·시계 없음): 데이터 점검, 시간순 검증, 승격 검사, 드리프트. 파일을 다루는 쪽은 lib/registry.ts.
import type { Bid, GroupModel, Scored } from "./data.ts";
import { fit, LOT_OR_SCRAP, MIN_TRAIN, predict, type Sale } from "./estimate.ts";
import { errorOf, inBand, scorecard } from "./score.ts";

// 기준값은 모두 여기 있다. 근거는 docs/MLOPS.md '기준값'(사용자가 정할 결정).
export const LIMITS = {
  data: {
    minRecentSales: 300, // 최근 90일에 학습에 쓸 수 있는 낙찰
    maxUsableDrop: 0.02, // 지금 버전보다 학습 건수가 줄어도 되는 비율
    maxMissing: { group: 0.3, year: 0.02, km: 0.08 }, // 최근 90일 낙찰의 빈 값 비율
    price: [50_000, 1_000_000_000], year: 1980, km: 2_000_000, // 벗어난 행이 하나라도 있으면 중단
    maxTwins: 0.001, // 번호만 다르고 물건명·연식·주행거리·가격·날짜가 같은 행의 비율
  },
  gate: { recentApe: 0.008, pooledApe: 0.004, coverage: 0.01, reach: 0.01, knownBias: 0.2, freshApe: 0.06 },
  drift: { psi: 0.2, minScored: 100, ape: 0.06, coverage: 0.72, bias: 0.12 },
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

// 학습에 쓴 낙찰(through까지)에 있는 연식을 계열마다 붙인다. 버전 폴더의 계수는 그대로 둔다
export const withYears = (groups: GroupModel[], sales: Usable[], through: string): GroupModel[] => {
  const by = Map.groupBy(sales.filter((s) => s.soldAt <= new Date(through)), (s) => s.group);
  return groups.map((g) => ({ ...g, years: [...new Set((by.get(g.group) ?? []).map((s) => s.year))].sort((a, b) => a - b) }));
};

export type Check = { name: string; ok: boolean; value: number; limit: string };

// exportedAt: bids.json을 만든 시각(UTC). prev: 지금 쓰는 버전이 학습할 때의 건수. bids는 upsert만 해서 줄어들 수 없다(ADR 0001)
export function checkData(bids: Bid[], exportedAt: string, prev?: { rows: number; sales: number }): Check[] {
  const L = LIMITS.data, sales = usable(bids);
  const end = bids.reduce((m, b) => (b.opened > m ? b.opened : m), "");
  const recentFrom = at(end).getTime() - RECENT_DAYS * DAY;
  const recent = bids.filter((b) => at(b.opened).getTime() >= recentFrom);
  const outside = (bad: (s: Usable) => boolean) => sales.filter(bad).length;
  const dup = (keys: string[]) => keys.length - new Set(keys).size;
  const max = (name: string, value: number, limit: number): Check => ({ name, ok: value <= limit, value: round(value), limit: `≤ ${limit}` });
  const min = (name: string, value: number, limit: number): Check => ({ name, ok: value >= limit, value, limit: `≥ ${limit}` });
  const exportedKst = new Date(exportedAt).getTime() + 9 * 3600_000; // 개찰 시각은 한국 시각을 UTC처럼 읽는다
  return [
    max("개찰 시각이 내보낸 시각보다 늦거나 날짜가 아님", bids.filter((b) => !(at(b.opened).getTime() <= exportedKst)).length, 0),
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
    max("내용이 같은 행 비율", dup(sales.map((s) => [s.name, s.year, s.km, s.price, Math.floor(s.soldAt.getTime() / DAY)].join("|"))) / (sales.length || 1), L.maxTwins),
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

export type Gate = { ok: boolean; reasons: string[]; windows: (Score | null)[]; pooled: Score | null; fresh: Score | null };

// 승격 검사: 지금 버전이 카드에 적어 둔 시험(같은 학습 마감일, 같은 채점 기간)을 새 코드와 데이터로 다시 봐서 적힌 점수와 비교한다.
// 새 모델은 최근 낙찰까지 학습했으므로 그대로 채점하면 답을 보고 푼 셈이라 이렇게 한다.
export function gate(live: { groups: GroupModel[]; through: string; windows: ({ trainBefore: string } & Score)[]; pooled: Score }, sales: Usable[]): Gate {
  const L = LIMITS.gate, reasons: string[] = [];
  const known = sales.filter((s) => s.soldAt <= new Date(live.through)), added = sales.filter((s) => s.soldAt > new Date(live.through));
  const cuts = live.windows.map((w) => w.trainBefore), exam = guessFolds(trainFolds(known, cuts), known);
  const windows = exam.map(score), pooled = score(exam.flat()), fresh = score(guess(trainGroups(known), added));
  // !(이하): NaN이나 빈 창도 거절되게
  const worse = (label: string, by: number, limit: number) => { if (!(by <= limit)) reasons.push(`${label} ${(by * 100).toFixed(2)}%p 나빠짐(허용 ${(limit * 100).toFixed(2)}%p)`); };
  const gap = (s?: Score | null) => (s ? Math.abs(s.coverage - 0.8) : NaN);
  worse("최근 창 오차 중앙값이", (windows.at(-1)?.medianApe ?? NaN) - live.windows.at(-1)!.medianApe, L.recentApe);
  worse("전체 창 오차 중앙값이", (pooled?.medianApe ?? NaN) - live.pooled.medianApe, L.pooledApe);
  worse("80% 범위 적중률이 목표에서", gap(pooled) - gap(live.pooled), L.coverage);
  worse("예측할 수 있는 차가", 1 - (pooled?.n ?? NaN) / live.pooled.n, L.reach);
  // 모든 가격이 같은 배율로 틀어지면 새 모델도 같이 배워 점수가 그대로다. 지금 모델이 이미 학습한 낙찰에서 크게 치우치면 기록이 바뀐 것이다.
  guessFolds(cuts.map((trainBefore) => ({ trainBefore, groups: live.groups })), known).map(score).forEach((s, i) => {
    if (!(Math.abs(s?.bias ?? NaN) <= L.knownBias)) reasons.push(`이미 학습한 낙찰의 기록이 바뀐 듯함: 지금 버전의 창 ${i + 1} 치우침 ${s?.bias}(허용 ±${L.knownBias})`);
  });
  if (added.length >= LIMITS.drift.minScored) worse("새로 들어온 낙찰의 오차가 적힌 최근 창보다", (fresh?.medianApe ?? NaN) - live.windows.at(-1)!.medianApe, L.freshApe);
  return { ok: reasons.length === 0, reasons, windows, pooled, fresh };
}

// ── 드리프트 ────────────────────────────────────────────────
// PSI(두 분포가 얼마나 다른지, 0이면 같음). 빈 칸이 있어도 계산되게 칸마다 0.5를 더한다
export function psi(ref: number[], cur: number[]): number {
  const share = (xs: number[]) => { const n = xs.reduce((s, x) => s + x, 0) + xs.length / 2; return xs.map((x) => (x + 0.5) / n); };
  const a = share(ref), b = share(cur);
  return round(b.reduce((s, v, i) => s + (v - a[i]) * Math.log(v / a[i]), 0));
}
const ageOf = (s: Usable) => s.soldAt.getUTCFullYear() - s.year; // 연식이 연 단위라 차령도 연 단위로 센다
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
export function drift(bids: Bid[], live: Scored[], promoted: { version: string; groups: GroupModel[]; trainedThrough: string; medianApe: number; windowBias: number[] }) {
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
      ...(Math.abs(s.bias) > L.bias ? [`${label} 치우침 ${s.bias} (기준 ±${L.bias}, +면 비싸게 예측)`] : []),
      ...(s.coverage < L.coverage ? [`${label} 80% 범위 적중 ${s.coverage} < ${L.coverage}`] : []),
    ];
    alerts.push(...bad);
    return bad.length ? "기준을 넘음" : "기준 안";
  };
  const logged = score(live.map((r) => ({ id: r.id, ape: Math.abs(errorOf(r)), bias: errorOf(r), inBand: inBand(r) })));
  const after = score(guess(promoted.groups, sales.filter((s) => s.soldAt > new Date(promoted.trainedThrough))));
  const recentBias = promoted.windowBias.at(-1)!;
  if (Math.abs(recentBias) > L.bias) alerts.push(`${promoted.version} 최근 검증 창 치우침 ${recentBias} (기준 ±${L.bias}, +면 비싸게 예측)`);
  return {
    windowBias: promoted.windowBias,
    dataEnd: day(new Date(end)), version: promoted.version, trainedThrough: promoted.trainedThrough, inputs, history,
    logged: { score: logged, judged: judge("마감 전 예측", logged) },
    afterTraining: { score: after, judged: judge(`${promoted.version} 학습 뒤 낙찰`, after) },
    alerts,
  };
}

// 예상가 옆에 붙일 안내. 드리프트 경고와 같은 기준을 쓴다: 건수가 모자라거나 치우침이 기준 안이면 붙이지 않는다.
export function biasNote(rows: Scored[]) {
  const s = scorecard(rows);
  if (!s || s.n < LIMITS.drift.minScored || Math.abs(s.bias) <= LIMITS.drift.bias) return null;
  const side = s.bias > 0 ? "높" : "낮", pct = Math.round(Math.abs(s.bias) * 100);
  return {
    short: `최근 실제보다 중앙값 ${pct}% ${side}게 나옴`,
    full: `마감 전에 남긴 예상가 ${s.n.toLocaleString()}건(${s.from}~${s.to} 개찰)을 실제 낙찰가와 비교하니 중앙값으로 ${pct}% ${side}았습니다. 예상가에는 이 차이를 반영하지 않았습니다.`,
  };
}
