// 낙찰 기록에 없는 연식의 예상가는 얼마나 틀리나: 반년 창마다 그 전 낙찰로만 학습하고, 창 안의 낙찰을 '학습한 연식 범위 안/밖'으로 나눠 맞혀 본다.
//   node scripts/year-range.ts   → data/year-range.json (DB 없이 public/data/bids.json만 읽음)
import { readFileSync, writeFileSync } from "node:fs";
import { decodeBids, type BidsFile } from "../lib/data.ts";
import { fit, predict, type Sale } from "../lib/estimate.ts";
import { usable } from "../lib/mlops.ts";

const file = JSON.parse(readFileSync(new URL("../public/data/bids.json", import.meta.url), "utf8")) as BidsFile;
const all = usable(decodeBids(file));
const FROM = 2020, HALVES = 14; // 2020-01부터 반년 창 14개(마지막은 2026-07~)

type Row = { gap: number; hole: boolean; ape: number; signed: number; inBand: boolean; group: string; year: number };
const rows: Row[] = [];
for (let i = 0; i < HALVES; i++) {
  const from = new Date(Date.UTC(FROM, i * 6, 1)), to = new Date(Date.UTC(FROM, i * 6 + 6, 1)), by = new Map<string, Sale[]>();
  for (const s of all) if (s.soldAt < from) by.set(s.group, [...(by.get(s.group) ?? []), s]);
  const models = new Map([...by].map(([g, ss]) => [g, { f: fit(ss), years: new Set(ss.map((s) => s.year)) }]));
  for (const s of all) {
    const m = models.get(s.group);
    if (s.soldAt < from || s.soldAt >= to || !m?.f) continue;
    const lo = Math.min(...m.years), hi = Math.max(...m.years), p = predict(m.f, s.year, s.km, s.soldAt), e = (p.price - s.price) / s.price;
    rows.push({ gap: s.year > hi ? s.year - hi : s.year < lo ? s.year - lo : 0, hole: !m.years.has(s.year), ape: Math.abs(e), signed: e, inBand: s.price >= p.low && s.price <= p.high, group: s.group, year: s.year });
  }
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1], r3 = (v: number) => +v.toFixed(3);
const score = (xs: Row[]) => (xs.length ? { n: xs.length, groups: new Set(xs.map((r) => r.group)).size, medianApe: r3(median(xs.map((r) => r.ape))), bias: r3(median(xs.map((r) => r.signed))), within20pct: r3(xs.filter((r) => r.ape <= 0.2).length / xs.length), interval80Coverage: r3(xs.filter((r) => r.inBand).length / xs.length) } : { n: 0 });
const out = {
  dataGeneratedAt: file.generatedAt, windows: { from: `${FROM}-01`, halves: HALVES },
  inRange: score(rows.filter((r) => r.gap === 0)),
  newer: { all: score(rows.filter((r) => r.gap > 0)), by1: score(rows.filter((r) => r.gap === 1)), by2plus: score(rows.filter((r) => r.gap >= 2)), by3plus: score(rows.filter((r) => r.gap >= 3)) },
  older: { all: score(rows.filter((r) => r.gap < 0)), by1: score(rows.filter((r) => r.gap === -1)), by2plus: score(rows.filter((r) => r.gap <= -2)) },
  hole: score(rows.filter((r) => r.gap === 0 && r.hole)),
};
writeFileSync(new URL("../data/year-range.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 1));
