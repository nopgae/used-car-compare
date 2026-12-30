// 결과를 아는 지난 매물로 입찰 판단(lib/advice.ts)을 돌려 본다. 읽기만 한다.
// 사용: npm run advice-check   (공고 글을 받아 둔 뒤 낙찰된 차만)
// 그때의 소매가는 모른다: 판단이 맞았는지가 아니라, 상태를 제대로 읽었는지와 낙찰가의 본전 소매가를 본다.
import mysql from "mysql2/promise";
import { blockReason, findings, judge, span, taxRate } from "../lib/advice.ts";
import type { Listing } from "../lib/data.ts";
import { dbConfig } from "../lib/db-config.ts";
import { won } from "../lib/format.ts";

const db = await mysql.createConnection({ ...dbConfig(), dateStrings: true });
const [rows] = await db.query<mysql.RowDataPacket[]>(
  `SELECT l.cltr_mng_no id, l.name, l.category, l.model_group, l.is_special, l.year, l.mileage_km, l.min_bid_won, l.predicted_won, b.price_won, d.etc_note etc, d.terms_note terms, d.caution_note cautions
   FROM car_details d JOIN bids b ON b.cltr_mng_no = d.cltr_mng_no AND b.status_cd = '0010' AND b.price_won IS NOT NULL
   JOIN listings l ON l.cltr_mng_no = b.cltr_mng_no AND l.pbct_cdtn_no = b.pbct_cdtn_no ORDER BY b.opened_at DESC, l.cltr_mng_no`,
);
await db.end();
const ratios: Record<string, number[]> = {};
for (const r of rows) {
  const n = (v: unknown) => (v == null ? null : Number(v));
  const l = { name: r.name, category: r.category, group: r.model_group, special: !!r.is_special, year: r.year, km: r.mileage_km } as Listing;
  const d = { etc: r.etc, terms: r.terms, cautions: r.cautions, appraisals: [] }, f = findings(l, d), block = blockReason(l, d), price = Number(r.price_won);
  const sort = block ? "계산 안 함" : f.some((x) => x.kind === "inspect") ? "점검 먼저" : f.some((x) => x.kind === "ask") ? "견적 필요" : f.length ? "금액 있음" : "안 적힘";
  // 낙찰가를 target으로 넣어 본전이 되는 소매가를 본다. 비용은 화면의 기본값
  const need = judge({ block, repairs: f, retail: [], taxRate: taxRate(l), transfer: 30_000, tow: { low: 25_000, high: 200_000 }, other: 0, margin: 0, minBid: null, predicted: price }).need;
  if (l.category === "승용차" || l.category === "SUV") (ratios[sort] ??= []).push(...(r.predicted_won ? [price / Number(r.predicted_won)] : []));
  console.log(`${r.id} | ${r.name.slice(0, 30)} | ${r.year} | 예상 ${won(n(r.predicted_won))} | 낙찰 ${won(price)} | ${sort} | ${f.map((x) => x.label + (x.cost ? ` ${span(x.cost)}` : "")).join(", ")} | 본전 소매가 ${need ? span(need) : "-"}`);
}
const median = (a: number[]) => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(`\n낙찰 ${rows.length}건. 승용차·SUV의 낙찰가 ÷ 예상가 중앙값`);
for (const [k, a] of Object.entries(ratios)) console.log(`  ${k}: 예상가 있는 ${a.length}건${a.length ? `, ${median(a).toFixed(2)}배` : ""}`);
