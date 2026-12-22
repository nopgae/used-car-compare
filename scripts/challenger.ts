// 지금 모델과 도전자(lib/pooled.ts)를 같은 낙찰 건으로 비교한다 → data/challenger.json. DB 없이 사이트용 JSON(public/data/bids.json)만 읽는다.
//   once: 기존 검증과 같은 방식(6개월 창 시작 때 한 번 학습).  monthly: 매달 다시 학습(서비스는 수집할 때마다 다시 학습한다)
// 창은 data/metrics.json의 마지막 날에 맞춘다. 사용: npm run challenger
// 값을 고른 기간을 다시 보려면 npm run challenger -- 2024-12-16 (출력만 하고 파일은 쓰지 않음)
import { readFileSync, writeFileSync } from "node:fs";
import { decodeBids } from "../lib/data.ts";
import { fit, LOT_OR_SCRAP, predict } from "../lib/estimate.ts";
import { fitPooled, predictPooled, type GroupSale } from "../lib/pooled.ts";

const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const other = process.argv[2];
const end = new Date(`${other ?? json("data/metrics.json").split.testTo}T23:59:00Z`);
const sales: (GroupSale & { minBid: number | null })[] = decodeBids(json("public/data/bids.json"))
  .filter((b) => !b.special && b.group && b.year !== null && b.km !== null && !LOT_OR_SCRAP.test(b.name))
  .map((b) => ({ group: b.group!, price: b.price, year: b.year!, km: b.km!, minBid: b.minBid, soldAt: new Date(`${b.opened.replace(" ", "T")}Z`) }));
const back = (months: number) => { const d = new Date(end); d.setUTCMonth(d.getUTCMonth() - months); return d; };

type Pair = { now: number; pooled: number; floor?: [number, number] }; // 절대 백분율 오차
function run(from: Date, to: Date): { pairs: Pair[]; rare: number[] } {
  const train = sales.filter((s) => s.soldAt < from), test = sales.filter((s) => s.soldAt >= from && s.soldAt < to);
  const fits = new Map([...Map.groupBy(train, (s) => s.group)].map(([g, s]) => [g, fit(s)]));
  const m = fitPooled(train, from);
  const pairs: Pair[] = [], rare: number[] = [];
  for (const s of test) {
    const err = (p: number) => Math.abs(p - s.price) / s.price;
    const b = predictPooled(m, s.group, s.year, s.km, s.soldAt), f = fits.get(s.group);
    if (b === null) continue;
    if (!f) { rare.push(err(b)); continue; } // 지금 모델은 30건 미만 계열을 예측하지 않는다
    const a = predict(f, s.year, s.km, s.soldAt).price;
    pairs.push({ now: err(a), pooled: err(b), ...(s.minBid && { floor: [err(Math.max(a, s.minBid)), err(Math.max(b, s.minBid))] }) });
  }
  return { pairs, rare };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const r3 = (v: number) => +v.toFixed(3);
let seed = 1;
const rand = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
// 같은 건끼리 짝지은 차이(도전자 − 지금)의 부트스트랩 95% 구간. −면 도전자가 낫다
function diff95(xs: [number, number][]) {
  const ds = Array.from({ length: 1000 }, () => {
    const pick = xs.map(() => xs[Math.floor(rand() * xs.length)]);
    return median(pick.map((p) => p[1])) - median(pick.map((p) => p[0]));
  }).sort((a, b) => a - b);
  return [r3(ds[25]), r3(ds[974])];
}
const score = (xs: [number, number][]) => ({
  n: xs.length, now: r3(median(xs.map((x) => x[0]))), pooled: r3(median(xs.map((x) => x[1]))),
  within20: { now: r3(xs.filter((x) => x[0] <= 0.2).length / xs.length), pooled: r3(xs.filter((x) => x[1] <= 0.2).length / xs.length) }, diff95: diff95(xs),
});
const both = (ps: Pair[]) => ({ plain: score(ps.map((p) => [p.now, p.pooled])), floor: score(ps.flatMap((p) => (p.floor ? [p.floor] : []))) });

const protocol = (step: number) => {
  const windows = [3, 2, 1, 0].map((k) => {
    const parts = Array.from({ length: 6 / step }, (_, i) => run(back(6 * (k + 1) - i * step), back(6 * (k + 1) - (i + 1) * step)));
    return { from: back(6 * (k + 1)).toISOString().slice(0, 10), pairs: parts.flatMap((p) => p.pairs), rare: parts.flatMap((p) => p.rare) };
  });
  const rare = windows.flatMap((w) => w.rare);
  return { windows: windows.map((w) => ({ from: w.from, ...both(w.pairs) })), pooled4: both(windows.flatMap((w) => w.pairs)), rareGroups: { n: rare.length, pooled: r3(median(rare)) } };
};
const out = { testTo: end.toISOString().slice(0, 10), once: protocol(6), monthly: protocol(1) };
if (!other) writeFileSync(new URL("../data/challenger.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
for (const k of ["once", "monthly"] as const) for (const f of ["plain", "floor"] as const)
  console.log(k, f, out[k].windows.map((w) => `${w[f].now}→${w[f].pooled} [${w[f].diff95}]`).join(" | "), "합산", JSON.stringify(out[k].pooled4[f]));
console.log("30건 미만 계열", out.once.rareGroups, out.monthly.rareGroups);
