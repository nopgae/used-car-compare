// 시세 추정 검증(walk-forward 백테스트): 최근 2년을 6개월 창 4개로 나누고, 창마다 그 이전 데이터로만 학습해 그 창의 낙찰가를 맞혀 본다.
// 한 번만 나눈 홀드아웃이 우연히 좋거나 나쁜 것인지 보려는 것. 맨 마지막 창이 화면·README의 대표 숫자다.
// 결과는 data/metrics.json으로 저장한다.
import { mkdir, writeFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { baseline, fit, floorAt, predict, predictX, SALES_WHERE, withMinBid, type Sale } from "../lib/estimate.ts";

const WINDOWS = 4, MONTHS = 6;

const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, dateStrings: true });
const [rows] = await db.query<mysql.RowDataPacket[]>(
  `SELECT model_group g, price_won p, year y, mileage_km km, opened_at t, min_bid_won mb FROM bids WHERE ${SALES_WHERE}`,
);
await db.end();

type Row = { g: string; sale: Sale };
const all: Row[] = rows.map((r) => ({
  g: r.g,
  sale: { price: Number(r.p), year: r.y, km: r.km, soldAt: new Date(`${r.t}Z`), minBid: r.mb === null ? null : Number(r.mb) },
}));
const last = new Date(Math.max(...all.map((r) => r.sale.soldAt.getTime())));
const monthsBefore = (n: number) => { const d = new Date(last); d.setUTCMonth(d.getUTCMonth() - n); return d; };

// 한 테스트 건의 결과. floor(기본 모델+최저입찰가 하한)·mb(최저입찰가를 변수로 넣은 변형)는 최저입찰가가 공고된 건에만 있다.
type Guess = { model: number; inBand: boolean };
type Pair = { y: number; model: number; base: number; inBand: boolean; floor?: Guess; mb?: Guess };
type Pick = (p: Pair) => number;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const r3 = (v: number) => +v.toFixed(3);
function score(pairs: Pair[], pick: Pick) {
  const ape = pairs.map((p) => Math.abs(pick(p) - p.y) / p.y);
  return {
    n: pairs.length,
    maeWon: Math.round(pairs.reduce((s, p) => s + Math.abs(pick(p) - p.y), 0) / pairs.length),
    mape: r3(ape.reduce((s, v) => s + v, 0) / ape.length),
    medianApe: r3(median(ape)),
    within20pct: r3(ape.filter((v) => v <= 0.2).length / ape.length),
  };
}
const coverage = (pairs: Pair[], hit: (p: Pair) => boolean) => r3(pairs.filter(hit).length / pairs.length);

function runWindow(from: Date, to: Date) {
  const byGroup = new Map<string, Sale[]>();
  const test: Row[] = [];
  for (const r of all) {
    if (r.sale.soldAt < from) byGroup.set(r.g, [...(byGroup.get(r.g) ?? []), r.sale]);
    else if (r.sale.soldAt < to) test.push(r);
  }
  const fits = new Map([...byGroup].map(([g, s]) => [g, fit(s)]));
  const mbFits = new Map([...byGroup].map(([g, s]) => [g, fit(s.filter((x) => x.minBid), withMinBid)]));
  const pairs: Pair[] = [];
  let notCompared = 0;
  for (const { g, sale } of test) {
    const f = fits.get(g);
    const b = baseline(byGroup.get(g) ?? [], sale.year);
    if (!f || b === null) { notCompared++; continue; }
    const m = predict(f, sale.year, sale.km, sale.soldAt);
    const pair: Pair = { y: sale.price, model: m.price, base: b, inBand: sale.price >= m.low && sale.price <= m.high };
    const guess = (q: { price: number; low: number; high: number }): Guess => ({ model: q.price, inBand: sale.price >= q.low && sale.price <= q.high });
    const mf = mbFits.get(g);
    if (mf && sale.minBid) {
      pair.floor = guess(floorAt(m, sale.minBid));
      pair.mb = guess(floorAt(predictX(mf, withMinBid(sale)), sale.minBid));
    }
    pairs.push(pair);
  }
  return { from, to, train: all.filter((r) => r.sale.soldAt < from).length, test: test.length, notCompared, groupsWithModel: [...fits.values()].filter(Boolean).length, pairs };
}

const windows = Array.from({ length: WINDOWS }, (_, i) => {
  const k = WINDOWS - 1 - i; // 오래된 창부터
  const to = k === 0 ? new Date(last.getTime() + 1) : monthsBefore(MONTHS * k);
  return runWindow(monthsBefore(MONTHS * (k + 1)), to);
});

const withMb = (ps: Pair[]) => ps.filter((p) => p.mb);
const guessScore = (ps: Pair[], key: "floor" | "mb") => ({ ...score(ps, (p) => p[key]!.model), interval80Coverage: coverage(ps, (p) => p[key]!.inBand) });
const summarize = (ps: Pair[]) => ({
  // A: 기본 모델 vs 기존 방식(둘 다 예측한 건)
  model: { ...score(ps, (p) => p.model), interval80Coverage: coverage(ps, (p) => p.inBand) },
  baseline: score(ps, (p) => p.base),
  // 최저입찰가가 공고된 건만 떼어 같은 건으로 비교: 기본 / 기본+하한(채택) / 최저입찰가를 변수로 넣은 변형+하한
  minBidSubset: {
    model: { ...score(withMb(ps), (p) => p.model), interval80Coverage: coverage(withMb(ps), (p) => p.inBand) },
    floorModel: guessScore(withMb(ps), "floor"),
    minBidModel: guessScore(withMb(ps), "mb"),
  },
});
const day = (d: Date) => d.toISOString().slice(0, 10);

const latest = windows[WINDOWS - 1];
const pooled = windows.flatMap((w) => w.pairs);
const bands: [string, (y: number) => boolean][] = [
  ["300만원 미만", (y) => y < 3e6], ["300만~1,000만원", (y) => y >= 3e6 && y < 1e7], ["1,000만원 이상", (y) => y >= 1e7],
];
// 최저입찰가가 공고된 건 기준
const segment = (ps: Pair[]) => ({ n: withMb(ps).length, model: score(withMb(ps), (p) => p.model).medianApe, floor: score(withMb(ps), (p) => p.floor!.model).medianApe });

const metrics = {
  generatedAt: new Date().toISOString(),
  method: "모델 계열별 log(낙찰가) ~ 차령 + log(주행거리) + 거래시점 최소제곱, 학습 30건 이상 계열만",
  baselineMethod: "같은 모델 계열, 연식 ±2년 낙찰가 평균(기존 car-price-estimator-demo 방식)",
  floorMethod: "기본 모델의 예측·80% 범위를 공고된 최저입찰가 아래로 내려가지 않게 받침(채택, /live 예측에 씀)",
  minBidMethod: "기본 식에 log(최저입찰가)를 설명변수로 더하고 같은 하한을 적용(비교용, 최근 창에서 흔들려 채택 안 함)",
  // 대표 숫자 = 가장 최근 6개월 창
  split: { trainBefore: day(latest.from), testFrom: day(latest.from), testTo: day(last) },
  counts: { usableSales: all.length, train: latest.train, test: latest.test, compared: latest.pairs.length, notCompared: latest.notCompared, groupsWithModel: latest.groupsWithModel },
  ...summarize(latest.pairs),
  backtest: windows.map((w) => ({ testFrom: day(w.from), testTo: day(new Date(Math.min(w.to.getTime(), last.getTime()))), train: w.train, compared: w.pairs.length, ...summarize(w.pairs) })),
  // 4개 창을 합쳐 가격대별로 나눈 오차 중앙값(최저입찰가가 공고된 건)
  byPrice: bands.map(([label, f]) => ({ label, ...segment(pooled.filter((p) => f(p.y))) })),
};
await mkdir("data", { recursive: true });
await writeFile("data/metrics.json", JSON.stringify(metrics, null, 2) + "\n");
console.log(JSON.stringify({ ...metrics, backtest: metrics.backtest.map((b) => ({ ...b, minBidSubset: undefined })) }, null, 1));
