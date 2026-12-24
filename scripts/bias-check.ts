// 최근 예측이 비싸게 나오는 까닭을 살피고, 거래시점 항을 고치는 방법 두 가지를 네 창에서 시험한다 → data/bias-check.json. 모델은 바꾸지 않는다.
// 두 방법은 결과를 보기 전에 정했고 학습 마감 전 데이터만 쓴다. 사용: npm run bias-check
import { readFileSync, writeFileSync } from "node:fs";
import { decodeBids, type GroupModel, type LiveFile } from "../lib/data.ts";
import { predict, solve, yearsSinceEpoch } from "../lib/estimate.ts";
import { cutoffs, day, median, trainFolds, usable, type Usable } from "../lib/mlops.ts";
import { errorOf } from "../lib/score.ts";

const json = (name: string) => JSON.parse(readFileSync(`public/data/${name}`, "utf8"));
const bids = decodeBids(json("bids.json")), sales = usable(bids), bidders = new Map(bids.map((b) => [b.id, b.bidders]));
const r3 = (v: number) => +v.toFixed(3);
let seed = 1;
const rand = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const ci95 = <T>(xs: T[], stat: (xs: T[]) => number) => {
  const v = Array.from({ length: 1000 }, () => stat(xs.map(() => xs[Math.floor(rand() * xs.length)]))).sort((a, b) => a - b);
  return [r3(v[25]), r3(v[974])];
};
const bias = (xs: number[]) => ({ n: xs.length, bias: r3(median(xs)), ci95: ci95(xs, median) });

// 1. 분기별 가격 수준: 계열·차령·주행거리를 맞춘 뒤 2026년 1분기 대비. 차령은 모델과 같은 연속 값(calendar=true면 연 단위)
const quarter = (d: Date) => `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
const BASE = "2026Q1", since = sales.filter((s) => s.soldAt >= new Date("2024-01-01"));
function priceLevel(rows: Usable[], calendar: boolean) {
  const others = [...new Set(rows.map((s) => quarter(s.soldAt)))].filter((q) => q !== BASE).sort();
  const table = rows.map((s) => [
    calendar ? s.soldAt.getUTCFullYear() - s.year : 2018 + yearsSinceEpoch(s.soldAt) - s.year, Math.log(Math.max(s.km, 1000)),
    ...others.map((q) => Number(quarter(s.soldAt) === q)), Math.log(s.price),
  ]);
  for (const ix of Map.groupBy(rows.keys(), (i) => rows[i].group).values()) // 계열 평균을 빼서 계열 차이를 없앤다
    for (let j = 0; j < table[0].length; j++) { const m = ix.reduce((a, i) => a + table[i][j], 0) / ix.length; for (const i of ix) table[i][j] -= m; }
  const k = table[0].length - 1;
  const coef = solve(table.map((r) => r.slice(0, k)), table.map((r) => r[k]));
  return Object.fromEntries([...others, BASE].sort().map((q) => [q, q === BASE ? 0 : r3(Math.exp(coef[2 + others.indexOf(q)]) - 1)]));
}

// 2. 거래시점 항 고치기. 멈춤: 학습 마감일의 시세에 멈춘다. 수준: 멈춘 뒤, 마감 전 180일 낙찰이 식보다 싸거나 비쌌던 중앙값만큼 전체를 옮긴다
const cuts = cutoffs(sales), folds = trainFolds(sales, cuts);
type Pred = { price: number; low: number; high: number };
const scaled = (p: Pred, k: number): Pred => ({ price: p.price * k, low: p.low * k, high: p.high * k });
const windows = folds.map((f, i) => {
  const cut = new Date(f.trainBefore), by = new Map(f.groups.map((g) => [g.group, g]));
  const inside = (a: Date, b?: string) => sales.filter((s) => s.soldAt >= a && (!b || s.soldAt < new Date(b)) && by.has(s.group));
  const base = (s: Usable) => predict(by.get(s.group)!, s.year, s.km, s.soldAt);
  const hold = (g: GroupModel, s: Usable) => Math.exp(g.coef[3] * (yearsSinceEpoch(cut) - yearsSinceEpoch(s.soldAt)));
  const level = Math.exp(median(inside(new Date(cut.getTime() - 180 * 86400_000), f.trainBefore).map((s) => Math.log(s.price / base(s).price))));
  const test = inside(cut, cuts[i + 1]);
  const rows = test.map((s) => {
    const now = base(s), held = scaled(now, hold(by.get(s.group)!, s));
    return { price: s.price, now, held, level: scaled(held, level) };
  });
  return { from: day(cut), level: r3(level), rows };
});
const KINDS = ["now", "held", "level"] as const;
type Row = (typeof windows)[number]["rows"][number];
const ape = (rows: Row[], k: (typeof KINDS)[number]) => median(rows.map((r) => Math.abs(r[k].price - r.price) / r.price));
const summary = (rows: Row[]) => ({ n: rows.length, ...Object.fromEntries(KINDS.map((k) => [k, {
  medianApe: r3(ape(rows, k)), bias: r3(median(rows.map((r) => r[k].price / r.price - 1))), coverage: r3(rows.filter((r) => r.price >= r[k].low && r.price <= r[k].high).length / rows.length),
  ...(k !== "now" && { diff95: ci95(rows, (xs) => ape(xs, k) - ape(xs, "now")) }),
}])) });

const out = {
  dataEnd: sales.map((s) => day(s.soldAt)).sort().at(-1),
  logged: bias((json("live.json") as LiveFile).scored.map(errorOf)),
  windows: windows.map((w) => ({ from: w.from, ...bias(w.rows.map((r) => r.now.price / r.price - 1)) })),
  priceLevel: { base: BASE, n: since.length, all: priceLevel(since, false), wholeYearAge: priceLevel(since, true), disposedOnly: priceLevel(since.filter((s) => s.property === "불용품"), false) },
  medianBidders: Object.fromEntries([...Map.groupBy(since, (s) => quarter(s.soldAt))].sort().map(([q, xs]) => [q, median(xs.flatMap((s) => bidders.get(s.id) ?? []))])),
  risingTrend: { groups: folds.at(-1)!.groups.length, rising: folds.at(-1)!.groups.filter((g) => g.coef[3] > 0).length },
  lastWindowByProperty: Object.fromEntries([...Map.groupBy(sales.filter((s) => s.soldAt >= new Date(cuts.at(-1)!)), (s) => s.property ?? "없음")].map(([k, xs]) => {
    const by = new Map(folds.at(-1)!.groups.map((g) => [g.group, g])), v = xs.filter((s) => by.has(s.group)).map((s) => predict(by.get(s.group)!, s.year, s.km, s.soldAt).price / s.price - 1);
    return [k, { n: v.length, bias: r3(median(v)) }];
  })),
  experiment: { windows: windows.map((w) => ({ from: w.from, levelFactor: w.level, ...summary(w.rows) })), pooled: summary(windows.flatMap((w) => w.rows)) },
};
writeFileSync("data/bias-check.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 1));
