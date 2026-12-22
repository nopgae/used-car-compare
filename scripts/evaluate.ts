// 시세 추정 검증(walk-forward 백테스트): 최근 2년을 6개월 창 4개로 나누고, 창마다 그 이전 데이터로만 학습해 그 창의 낙찰가를 맞혀 본다.
// 한 번만 나눈 홀드아웃이 우연히 좋거나 나쁜 것인지 보려는 것. 맨 마지막 창이 화면·README의 대표 숫자다.
// 결과는 data/metrics.json으로 저장한다.
import { mkdir, writeFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { baseline, fit, floorAt, predict, predictX, SALES_WHERE, withMinBid, type Sale } from "../lib/estimate.ts";
import {
  auc, brier, calibration, chains, FIRST_ROUND_FEATURES, firstRoundX, logistic, predictProb, priceAtFirstRound, soldAtFirst, type ItemInfo,
} from "../lib/timing.ts";

const WINDOWS = 4, MONTHS = 6;

const db = await mysql.createConnection({ ...dbConfig(), dateStrings: true });
const [rows] = await db.query<mysql.RowDataPacket[]>(
  // first_mb·first_at: 그 물건이 처음 실제로 열린 회차(낙찰·유찰·수의계약가능, lib/timing.ts와 같은 정의)의 최저입찰가·개찰일
  `SELECT model_group g, property_type pt, price_won p, year y, mileage_km km, opened_at t, min_bid_won mb, f.first_mb fmb, f.first_at fat FROM bids
   LEFT JOIN (SELECT cltr_mng_no, min_bid_won first_mb, opened_at first_at FROM (
     SELECT cltr_mng_no, min_bid_won, opened_at, ROW_NUMBER() OVER (PARTITION BY cltr_mng_no ORDER BY opened_at, pbct_cdtn_no) rn
     FROM bids WHERE status_cd IN ('0010', '0011', '0009')) x WHERE rn = 1) f USING (cltr_mng_no)
   WHERE ${SALES_WHERE}`,
);
const [roundRows] = await db.query<mysql.RowDataPacket[]>(
  `SELECT cltr_mng_no item, status_cd status, min_bid_won min_bid, opened_at at, property_type pt, model_group g, year y, mileage_km km,
          is_special sp, name FROM bids ORDER BY cltr_mng_no, opened_at, pbct_cdtn_no`,
);
await db.end();

type Row = { g: string; pt: string; firstMinBid: number | null; firstAt: Date | null; sale: Sale };
const all: Row[] = rows.map((r) => ({
  g: r.g, pt: r.pt, firstMinBid: r.fmb === null ? null : Number(r.fmb), firstAt: r.fat === null ? null : new Date(`${r.fat}Z`),
  sale: { price: Number(r.p), year: r.y, km: r.km, soldAt: new Date(`${r.t}Z`), minBid: r.mb === null ? null : Number(r.mb) },
}));
const last = new Date(Math.max(...all.map((r) => r.sale.soldAt.getTime())));
const monthsBefore = (n: number) => { const d = new Date(last); d.setUTCMonth(d.getUTCMonth() - n); return d; };

// 한 테스트 건의 결과. floor(기본 모델+그 회차 최저입찰가 하한)·floorFirst(첫 회차 최저입찰가 하한)·mb(최저입찰가를 변수로 넣은 변형)는
// 그 회차와 첫 회차 최저입찰가가 모두 있는 건에만 있다.
type Guess = { model: number; inBand: boolean };
type Pair = { y: number; pt: string; model: number; base: number; inBand: boolean; floor?: Guess; floorFirst?: Guess; mb?: Guess };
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
  for (const { g, pt, firstMinBid, firstAt, sale } of test) {
    const f = fits.get(g);
    const b = baseline(byGroup.get(g) ?? [], sale.year);
    if (!f || b === null) { notCompared++; continue; }
    const m = predict(f, sale.year, sale.km, sale.soldAt);
    const pair: Pair = { y: sale.price, pt, model: m.price, base: b, inBand: sale.price >= m.low && sale.price <= m.high };
    const guess = (q: { price: number; low: number; high: number }): Guess => ({ model: q.price, inBand: sale.price >= q.low && sale.price <= q.high });
    const mf = mbFits.get(g);
    if (mf && sale.minBid && firstMinBid) {
      pair.floor = guess(floorAt(m, sale.minBid));
      // 첫 공고 시점에는 낙찰일을 모르므로 시점 변수도 첫 회차 개찰일로 둔다
      pair.floorFirst = guess(floorAt(predict(f, sale.year, sale.km, firstAt ?? sale.soldAt), firstMinBid));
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
const guessScore = (ps: Pair[], key: "floor" | "floorFirst" | "mb") => ({ ...score(ps, (p) => p[key]!.model), interval80Coverage: coverage(ps, (p) => p[key]!.inBand) });
const summarize = (ps: Pair[]) => ({
  // A: 기본 모델 vs 기존 방식(둘 다 예측한 건)
  model: { ...score(ps, (p) => p.model), interval80Coverage: coverage(ps, (p) => p.inBand) },
  baseline: score(ps, (p) => p.base),
  // 최저입찰가가 있는 건만 떼어 같은 건으로 비교: 기본 / 기본+그 회차 하한(채택, /live) / 기본+첫 회차 하한 / 최저입찰가를 변수로 넣은 변형+하한
  minBidSubset: {
    model: { ...score(withMb(ps), (p) => p.model), interval80Coverage: coverage(withMb(ps), (p) => p.inBand) },
    floorModel: guessScore(withMb(ps), "floor"),
    floorFirstModel: guessScore(withMb(ps), "floorFirst"),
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
const segment = (ps: Pair[]) => ({
  n: withMb(ps).length, model: score(withMb(ps), (p) => p.model).medianApe,
  floor: score(withMb(ps), (p) => p.floor!.model).medianApe, floorFirst: score(withMb(ps), (p) => p.floorFirst!.model).medianApe,
});

// 재산 유형별(4개 창 합산, 전체 비교 건): bias = (예측-실제)/실제의 중앙값. +면 비싸게, -면 싸게 예측
const props = [...new Set(pooled.map((p) => p.pt))].map((pt) => pooled.filter((p) => p.pt === pt)).filter((ps) => ps.length >= 50);
const byProperty = props.map((ps) => ({
  label: ps[0].pt, n: ps.length, medianApe: score(ps, (p) => p.model).medianApe,
  bias: r3(median(ps.map((p) => (p.model - p.y) / p.y))), interval80Coverage: coverage(ps, (p) => p.inBand),
})).sort((a, b) => b.n - a.n);

// ── 회수 시점: 첫 회차에 낙찰되나(이진) ─────────────────────────────
// 같은 6개월 창 4개. 창은 물건의 첫 회차 개찰일로 나누고, 그 전에 첫 회차가 있었던 물건으로만 학습한다(결과는 첫 회차 날 바로 정해짐).
function firstRound() {
  const cs = chains(roundRows.map((r) => ({ item: r.item, status: r.status, minBid: r.min_bid === null ? null : Number(r.min_bid), at: r.at })))
    .filter((c) => c.start >= "2019-01-01"); // 추정 시세에 전년까지 데이터가 필요
  const info = new Map<string, ItemInfo>();
  for (const r of roundRows) if (!info.has(r.item)) info.set(r.item, r as unknown as ItemInfo);
  const priced = priceAtFirstRound(cs, info, all).map((p) => ({ ...p, at: new Date(`${p.c.start}Z`), y: soldAtFirst(p.c), x: firstRoundX(p) }));
  const BANDS = [0.6, 0.9, 1.2]; // /timing 표와 같은 배율 구간
  const bandOf = (ratio: number) => BANDS.filter((b) => ratio >= b).length;
  const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
  type P = { y: number; overall: number; band: number; model: number };
  const runs = windows.map((w) => {
    const train = priced.filter((p) => p.at < w.from), test = priced.filter((p) => p.at >= w.from && p.at < w.to);
    const rate = mean(train.map((p) => p.y));
    const bandRate = [0, 1, 2, 3].map((k) => { const ys = train.filter((p) => bandOf(p.ratio) === k).map((p) => p.y); return ys.length ? mean(ys) : rate; });
    const coef = logistic(train.map((p) => p.x), train.map((p) => p.y));
    const pairs: P[] = test.map((p) => ({ y: p.y, overall: rate, band: bandRate[bandOf(p.ratio)], model: predictProb(coef, p.x) }));
    return { w, train: train.length, coef, pairs };
  });
  const r4 = (v: number) => +v.toFixed(4);
  const judge = (ps: P[]) => Object.fromEntries((["overall", "band", "model"] as const).map((k) => [k, {
    auc: r3(auc(ps.map((p) => p[k]), ps.map((p) => p.y))), brier: r4(brier(ps.map((p) => p[k]), ps.map((p) => p.y))),
  }]));
  const all4 = runs.flatMap((r) => r.pairs);
  const EDGES = [0, 0.5, 0.7, 0.8, 0.9, 0.95, 1];
  const calib = (k: keyof P) => calibration(all4.map((p) => p[k]), all4.map((p) => p.y), EDGES)
    .map((c) => ({ ...c, predicted: c.predicted === null ? null : r3(c.predicted), actual: c.actual === null ? null : r3(c.actual) }));
  return {
    method: "로지스틱 회귀: P(첫 회차 낙찰) ~ log(첫 최저입찰가÷추정 시세) + 차령 + log(주행거리) + 재산유형(기준 불용품). 추정 시세는 그해 1월 1일 전 낙찰로만 학습",
    baselines: { overall: "학습 기간 전체 1회차 낙찰률을 모두에게", band: "학습 기간 배율 구간(0.6/0.9/1.2배)별 1회차 낙찰률" },
    usableItems: priced.length,
    backtest: runs.map(({ w, train, pairs }) => ({
      testFrom: day(w.from), testTo: day(new Date(Math.min(w.to.getTime(), last.getTime()))), train, n: pairs.length,
      soldAtFirstRate: r3(mean(pairs.map((p) => p.y))), ...judge(pairs),
    })),
    pooled: { n: all4.length, ...judge(all4) },
    // 4개 창 합산: 예측 확률 구간별 평균 예측 vs 실제 1회차 낙찰 비율
    calibration: { model: calib("model"), band: calib("band") },
    // 가장 최근 창 학습 계수(해석용): exp(계수) = 그 특징이 1 늘 때 낙찰 오즈가 몇 배가 되나
    latestCoef: FIRST_ROUND_FEATURES.map((name, i) => ({ name, coef: r3(runs[WINDOWS - 1].coef[i]), oddsRatio: r3(Math.exp(runs[WINDOWS - 1].coef[i])) })),
  };
}

const metrics = {
  generatedAt: new Date().toISOString(),
  method: "모델 계열별 log(낙찰가) ~ 차령 + log(주행거리) + 거래시점 최소제곱, 학습 30건 이상 계열만",
  baselineMethod: "같은 모델 계열, 연식 ±2년 낙찰가 평균(기존 car-price-estimator-demo 방식)",
  floorMethod: "기본 모델의 예측·80% 범위를 낙찰된 그 회차의 최저입찰가 아래로 내려가지 않게 받침(채택). /live는 회차마다 따로 예측하고 그 회차 최저입찰가는 공고 때 미리 정해져 있어 정보 시점이 같다",
  floorFirstMethod: "첫 공고 시점에 최종 낙찰가를 맞히는 상황: 시점 변수를 첫 회차 개찰일로 두고, 하한을 그 물건의 첫 회차 최저입찰가로 건 것. 유찰 뒤 최저입찰가가 내려가 실제 낙찰가가 이보다 낮을 수 있다",
  minBidMethod: "기본 식에 log(최저입찰가)를 설명변수로 더하고 같은 하한을 적용(비교용, 최근 창에서 흔들려 채택 안 함)",
  // 대표 숫자 = 가장 최근 6개월 창
  split: { trainBefore: day(latest.from), testFrom: day(latest.from), testTo: day(last) },
  // 낙찰가가 최저입찰가보다 낮은 건수: 같은 회차 기준과 첫 회차 기준
  belowMinBid: {
    sameRound: { n: all.filter((r) => r.sale.minBid).length, below: all.filter((r) => r.sale.minBid && r.sale.price < r.sale.minBid).length },
    firstRound: { n: all.filter((r) => r.firstMinBid).length, below: all.filter((r) => r.firstMinBid && r.sale.price < r.firstMinBid).length },
  },
  counts: { usableSales: all.length, train: latest.train, test: latest.test, compared: latest.pairs.length, notCompared: latest.notCompared, groupsWithModel: latest.groupsWithModel },
  ...summarize(latest.pairs),
  backtest: windows.map((w) => ({ testFrom: day(w.from), testTo: day(new Date(Math.min(w.to.getTime(), last.getTime()))), train: w.train, compared: w.pairs.length, ...summarize(w.pairs) })),
  // 4개 창을 합쳐 가격대별로 나눈 오차 중앙값(최저입찰가가 공고된 건)
  byPrice: bands.map(([label, f]) => ({ label, ...segment(pooled.filter((p) => f(p.y))) })),
  byProperty,
  firstRoundSale: firstRound(),
};
await mkdir("data", { recursive: true });
await writeFile("data/metrics.json", JSON.stringify(metrics, null, 2) + "\n");
console.log(JSON.stringify({ ...metrics, backtest: metrics.backtest.map((b) => ({ ...b, minBidSubset: undefined })) }, null, 1));
