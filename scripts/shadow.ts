// 도전자 모델(lib/pooled.ts)의 그림자 예측: 방금 수집에서 처음 본 회차마다 지금 모델과 같은 시점·같은 정보로 예측해 shadow_predictions에 쌓는다.
// 화면의 예상 낙찰가는 바꾸지 않는다. 한 번 넣은 값은 고치지 않는다(마감 전 예측). 사용: npm run shadow (snapshot 뒤에)
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { LOT_OR_SCRAP, SALES_WHERE } from "../lib/estimate.ts";
import { fitPooled, predictPooled } from "../lib/pooled.ts";
import { logged } from "../lib/runs.ts";

const db = await mysql.createConnection({ ...dbConfig(), dateStrings: true });
try {
  await db.query(/CREATE TABLE IF NOT EXISTS shadow_predictions [\s\S]*?\n\);/.exec(readFileSync("db/schema.sql", "utf8"))![0]);
  await logged(db, "shadow", async () => {
    const [sales] = await db.query<mysql.RowDataPacket[]>(
      `SELECT model_group g, price_won p, year y, mileage_km km, opened_at t FROM bids WHERE ${SALES_WHERE}`,
    );
    const nowKst = new Date(Date.now() + 9 * 3600_000); // opened_at과 같은 방식(한국 시각을 UTC처럼 읽음)
    const m = fitPooled(sales.map((s) => ({ group: s.g, price: Number(s.p), year: s.y, km: s.km, soldAt: new Date(`${s.t}Z`) })), nowKst);
    // 이번 수집에서 처음 본 회차만: 나중에 본 회차까지 넣으면 도전자가 더 새 데이터를 보고 예측하게 된다
    const [open] = await db.query<mysql.RowDataPacket[]>(
      `SELECT cltr_mng_no id, pbct_cdtn_no cdtn, name, model_group g, year y, mileage_km km, min_bid_won mb, bid_end_at e FROM listings
       WHERE first_seen_at = (SELECT MAX(last_seen_at) FROM listings) AND NOT is_special AND model_group IS NOT NULL AND year IS NOT NULL AND mileage_km IS NOT NULL`,
    );
    const at = nowKst.toISOString().slice(0, 19).replace("T", " ");
    const rows = open.filter((l) => !LOT_OR_SCRAP.test(l.name)).flatMap((l) => {
      const p = predictPooled(m, l.g, l.y, l.km, l.e ? new Date(`${l.e}Z`) : nowKst);
      return p === null ? [] : [[l.id, l.cdtn, Math.round(Math.max(p, Number(l.mb ?? 0))), at]];
    });
    if (rows.length) await db.query("INSERT IGNORE INTO shadow_predictions (cltr_mng_no, pbct_cdtn_no, predicted_won, predicted_at) VALUES ?", [rows]);
    console.log(`그림자 예측: 처음 본 회차 ${open.length}건 중 ${rows.length}건`);
    return { calls: 0, rows: rows.length };
  });
} finally {
  await db.end();
}
