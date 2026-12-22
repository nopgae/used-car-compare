// 비슷한 차 묶기: 공고 시점에 아는 특징(차령, 주행거리, 추정 시세, 차종)을 표준화해 k-평균으로 묶고, 실루엣 점수로 k를 고른다.
// 군집마다 대표값과 1회차 낙찰률·낙찰가율을 data/clusters.json에 남긴다(/estimate가 읽음).
import { mkdir, writeFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { clusterNumeric, clusterX, fitScaler, kmeans, rng, silhouette } from "../lib/cluster.ts";
import { median } from "../lib/compare.ts";
import { SALES_WHERE, type Sale } from "../lib/estimate.ts";
import { chains, priceAtFirstRound, soldAtFirst, type ItemInfo } from "../lib/timing.ts";

const CATEGORIES = ["승용차", "화물차", "승합차", "버스", "SUV"]; // 나머지(기타차량 등)는 모두 0
const K_RANGE = [2, 3, 4, 5, 6, 7, 8], SEEDS = [1, 2, 3, 4, 5], SAMPLE = 2000;

const db = await mysql.createConnection({ ...dbConfig(), dateStrings: true });
const [rows] = await db.query<mysql.RowDataPacket[]>(
  `SELECT cltr_mng_no item, status_cd status, min_bid_won min_bid, opened_at at, property_type pt, model_group g, year y, mileage_km km,
          is_special sp, name, category, price_won price FROM bids ORDER BY cltr_mng_no, opened_at, pbct_cdtn_no`,
);
const [salesRows] = await db.query<mysql.RowDataPacket[]>(
  `SELECT model_group g, price_won p, year y, mileage_km km, opened_at t FROM bids WHERE ${SALES_WHERE}`,
);
await db.end();

const cs = chains(rows.map((r) => ({ item: r.item, status: r.status, minBid: r.min_bid === null ? null : Number(r.min_bid), at: r.at })))
  .filter((c) => c.start >= "2019-01-01"); // 추정 시세에 전년까지 데이터가 필요
const info = new Map<string, mysql.RowDataPacket>();
const salePrice = new Map<string, number>();
for (const r of rows) {
  if (!info.has(r.item)) info.set(r.item, r);
  if (r.status === "0010" && r.price !== null && !salePrice.has(r.item)) salePrice.set(r.item, Number(r.price)); // 첫 낙찰가
}
const sales = salesRows.map((s) => ({ g: s.g as string, sale: { price: Number(s.p), year: s.y, km: s.km, soldAt: new Date(`${s.t}Z`) } as Sale }));
const priced = priceAtFirstRound(cs, info as unknown as Map<string, ItemInfo>, sales).map((p) => {
  const r = info.get(p.c.item)!;
  return { ...p, estimate: p.c.firstMinBid! / p.ratio, category: r.category as string | null, group: r.g as string, price: salePrice.get(p.c.item) ?? null };
});

const scaler = fitScaler(priced.map((p) => clusterNumeric(p.age, p.km, p.estimate)));
const X = priced.map((p) => clusterX(scaler, CATEGORIES, p.age, p.km, p.estimate, p.category));

const dist2 = (a: number[], b: number[]) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);
const best = (k: number) => SEEDS.map((seed) => kmeans(X, k, seed))
  .map((r) => ({ ...r, inertia: X.reduce((s, x, i) => s + dist2(x, r.centers[r.labels[i]]), 0) }))
  .sort((a, b) => a.inertia - b.inertia)[0]; // 시작점 5개 중 군집 안 거리 합이 가장 작은 것

const r = rng(42);
const sampleIdx = X.map((_, i) => [r(), i]).sort((a, b) => a[0] - b[0]).slice(0, SAMPLE).map(([, i]) => i);
const byK = K_RANGE.map((k) => {
  const run = best(k);
  return { k, run, silhouette: +silhouette(sampleIdx.map((i) => X[i]), sampleIdx.map((i) => run.labels[i])).toFixed(3) };
});
const chosen = byK.reduce((a, b) => (b.silhouette > a.silhouette ? b : a));

const r3 = (v: number | null) => (v === null ? null : +v.toFixed(3));
const clusters = chosen.run.centers.map((_, c) => {
  const m = priced.filter((_, i) => chosen.run.labels[i] === c);
  const sold = m.filter((p) => p.c.sold && p.price);
  const count = (key: (p: (typeof m)[number]) => string) => {
    const t = new Map<string, number>();
    for (const p of m) t.set(key(p), (t.get(key(p)) ?? 0) + 1);
    return [...t].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => ({ name, share: r3(n / m.length) }));
  };
  return {
    id: c, n: m.length,
    age: r3(median(m.map((p) => p.age))), km: median(m.map((p) => p.km)), estimate: Math.round(median(m.map((p) => p.estimate))!),
    categories: count((p) => p.category ?? "미상"), groups: count((p) => p.group),
    soldAtFirstRate: r3(m.reduce((s, p) => s + soldAtFirst(p.c), 0) / m.length),
    priceToEstimate: r3(median(sold.map((p) => p.price! / p.estimate))),      // 낙찰가 ÷ 추정 시세
    priceToFirstMinBid: r3(median(sold.map((p) => p.price! / p.c.firstMinBid!))), // 낙찰가 ÷ 첫 최저입찰가
  };
}).sort((a, b) => b.n - a.n);

// /estimate에서 입력한 모델 계열의 차종을 알기 위한 표: 계열마다 가장 흔한 차종
const groupCategory: Record<string, string> = {};
const tally = new Map<string, Map<string, number>>();
for (const p of priced) {
  if (!p.category) continue;
  const t = tally.get(p.group) ?? new Map<string, number>();
  t.set(p.category, (t.get(p.category) ?? 0) + 1);
  tally.set(p.group, t);
}
for (const [g, t] of tally) groupCategory[g] = [...t].sort((a, b) => b[1] - a[1])[0][0];

const out = {
  generatedAt: new Date().toISOString(),
  method: "k-평균(k-means++ 시작점 5개 중 군집 안 거리 합이 가장 작은 것), 특징: 차령·log(주행거리)·log(추정 시세) 표준화 + 차종 0/1. k는 표본 2,000개의 실루엣 점수가 가장 높은 것",
  population: "2019년 이후 첫 회차, 추정 시세를 낼 수 있는 일반 차량(특수 개조·여러 대 묶음·폐차 조건 제외). 추정 시세는 그해 1월 1일 전 낙찰로만 학습",
  n: priced.length,
  categories: CATEGORIES,
  scaler: { mean: scaler.mean.map((v) => +v.toFixed(6)), sd: scaler.sd.map((v) => +v.toFixed(6)) },
  silhouetteByK: byK.map(({ k, silhouette }) => ({ k, silhouette })),
  k: chosen.k,
  // 화면에서 새 차를 군집에 배정할 때 쓰는 중심(표준화된 좌표), clusters와 같은 순서
  centers: clusters.map((c) => chosen.run.centers[c.id].map((v) => +v.toFixed(4))),
  clusters: clusters.map((c, i) => ({ ...c, id: i })),
  groupCategory,
};
await mkdir("data", { recursive: true });
await writeFile("data/clusters.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ ...out, groupCategory: undefined, centers: undefined }, null, 1));
