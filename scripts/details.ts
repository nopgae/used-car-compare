// 진행 중 공매의 처음 보는 차마다 온비드 차량 물건상세를 한 번 받아 공고 글(상태·부대조건·유의사항)을 car_details에 쌓는다.
// 사용: npm run details   (snapshot 뒤에)
// 덤프가 공개 data 브랜치로 가므로 사람 이름·연락처는 저장 전에 가린다(lib/detail.ts).
// API가 입찰 중·예정 물건만 준다(지난 낙찰은 NODATA): 지금 쌓아 두지 않으면 나중에 효과를 시험할 수 없다.
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { isScrap, toDetail } from "../lib/detail.ts";
import { withRetry } from "../lib/retry.ts";
import { logged } from "../lib/runs.ts";

const API = "https://apis.data.go.kr/B010003/OnbidCarDtlSrvc2/getCarDtlInf2";
const MAX_CALLS = 300; // 하루 한도 1,000번, 하루 두 번 실행. 남은 차는 다음 실행이 받는다
const key = process.env.DATA_GO_KR_KEY;
if (!key) throw new Error("DATA_GO_KR_KEY를 .env에 넣어야 합니다");

// 물건이 없으면(03 NODATA, 그사이 마감) null
const getDetail = (mng: string, cdtn: number) => withRetry(`상세 ${mng}`, async () => {
  const q = new URLSearchParams({ serviceKey: key, pageNo: "1", numOfRows: "10", resultType: "json", cltrMngNo: mng, pbctCdtnNo: String(cdtn) });
  const body = await (await fetch(`${API}?${q}`, { signal: AbortSignal.timeout(20_000) })).json();
  if (body?.result?.resultCode === "03") return null;
  if (body?.header?.resultCode !== "00") throw new Error(JSON.stringify(body).slice(0, 200));
  const item = body.body?.items?.item;
  return ((Array.isArray(item) ? item[0] : item) ?? null) as Record<string, unknown> | null;
}, [5_000]);

const db = await mysql.createConnection({ ...dbConfig(), dateStrings: true });
try {
  // 되살린 덤프에 아직 이 표가 없을 수 있다. 정의는 db/schema.sql 한 곳에만 둔다
  await db.query(/CREATE TABLE IF NOT EXISTS car_details [\s\S]*?\n\);/.exec(readFileSync("db/schema.sql", "utf8"))![0]);
  await logged(db, "details", async () => {
    const [todo] = await db.query<mysql.RowDataPacket[]>(
      `SELECT l.cltr_mng_no mng, MIN(l.pbct_cdtn_no) cdtn FROM listings l LEFT JOIN car_details d ON d.cltr_mng_no = l.cltr_mng_no
       WHERE l.last_seen_at = (SELECT MAX(last_seen_at) FROM listings) AND d.cltr_mng_no IS NULL
         AND (l.bid_end_at IS NULL OR l.bid_end_at >= DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR))
       GROUP BY l.cltr_mng_no ORDER BY MIN(l.bid_end_at) LIMIT ${MAX_CALLS}`,
    );
    let calls = 0, rows = 0, failed = 0, inARow = 0, last = "";
    for (const { mng, cdtn } of todo) {
      calls++;
      try {
        const it = await getDetail(mng, cdtn);
        inARow = 0;
        if (it) {
          const d = toDetail(it);
          const [r] = await db.query<mysql.ResultSetHeader>(
            `INSERT IGNORE INTO car_details (cltr_mng_no, pbct_cdtn_no, etc_note, terms_note, caution_note, appraisals, fetched_at)
             VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR))`,
            [mng, cdtn, d.etc, d.terms, d.cautions, JSON.stringify(d.appraisals)],
          );
          rows += r.affectedRows;
        }
      } catch (e) {
        failed++;
        last = (e as Error).message;
        if (++inARow >= 3) break; // API가 안 되는 중이면 나머지는 다음 실행에
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    console.log(`상세: 처음 보는 차 ${todo.length}대, 저장 ${rows}대, 실패 ${failed}대, API ${calls}회`);
    // 아직 마감 전인 회차 중 폐차 조건 매각에 표시를 남긴다. 결과를 본 뒤에는 표시하지 않는다: 채점에서 빼는 근거라서(scripts/export.ts)
    const [has] = await db.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM listings LIKE 'scrap_at'");
    if (!has.length) await db.query("ALTER TABLE listings ADD COLUMN scrap_at DATETIME NULL AFTER onbid_url");
    const [open] = await db.query<mysql.RowDataPacket[]>(
      `SELECT l.cltr_mng_no mng, l.pbct_cdtn_no cdtn, l.name, d.etc_note etc, d.terms_note terms, d.caution_note cautions
       FROM listings l LEFT JOIN car_details d ON d.cltr_mng_no = l.cltr_mng_no
       WHERE l.scrap_at IS NULL AND l.bid_end_at >= DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)`,
    );
    const scrap = open.filter((l) => isScrap(l.name, { etc: l.etc, terms: l.terms, cautions: l.cautions, appraisals: [] }));
    if (scrap.length) await db.query("UPDATE listings SET scrap_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR) WHERE (cltr_mng_no, pbct_cdtn_no) IN (?)", [scrap.map((l) => [l.mng, l.cdtn])]);
    console.log(`폐차 조건 매각으로 새로 표시: ${scrap.length}회차`);
    if (failed) throw new Error(`${failed}대 실패(저장 ${rows}대, API ${calls}회): ${last}`);
    return { calls, rows };
  });
} finally {
  await db.end();
}
