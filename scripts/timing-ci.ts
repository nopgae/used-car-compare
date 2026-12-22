// /timing '몇 번째 회차까지 팔렸나' 표의 95% 구간: 물건 단위 부트스트랩. 빌드·화면에서 돌리기엔 무거워
// evaluate·cluster처럼 미리 계산해 data/timing-ci.json에 둔다(/timing이 읽음). 시드 고정이라 같은 DB면 같은 결과.
import { mkdir, writeFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { bootstrap, cumulativeIncidence, cumulativeSold, END_EVENTS, endPoints, ROUND_GRID, timingSet, type Chain, type End } from "../lib/timing.ts";

const REPS = 500, SEED = 1;
const db = await mysql.createConnection({ ...dbConfig(), dateStrings: true });
const [rows] = await db.query<mysql.RowDataPacket[]>(
  "SELECT cltr_mng_no item, status_cd status, min_bid_won min_bid, opened_at at, property_type pt FROM bids ORDER BY cltr_mng_no, opened_at, pbct_cdtn_no",
);
await db.end();

const { cs, ends, types } = timingSet(rows.map((r) => ({ item: r.item, status: r.status, minBid: r.min_bid === null ? null : Number(r.min_bid), at: r.at, pt: r.pt })));
const last = ROUND_GRID.length - 1;
// 회차별 누적 낙찰 비율 + 마지막 회차까지 안 팔리고 끝났을 비율
const stat = (s: ReturnType<typeof endPoints>) => { const c = cumulativeIncidence(s, ROUND_GRID, END_EVENTS); return [...c.sold, c.private[last] + c.stopped[last]]; };
const r3 = (v: number) => +v.toFixed(3);

const count = (e: End) => cs.filter((c) => ends.get(c) === e).length;
const t0 = Date.now();
const out = {
  generatedAt: new Date().toISOString(),
  method: `물건 단위 부트스트랩 ${REPS}회(시드 ${SEED}), 2.5·97.5 백분위. 진행 중·끝남 구분은 그대로 두고 물건만 다시 뽑는다`,
  reps: REPS,
  dataEnd: rows.reduce((m, r) => (r.at > m ? r.at : m), "").slice(0, 10),
  // 문서 본문이 쓰는 숫자: 결말별 물건 수, 끝난 물건까지 절단으로 두던 카플란-마이어(전체)
  ends: { sold: count("sold"), open: count("open"), private: count("private"), stopped: count("stopped") },
  kaplanMeier: cumulativeSold(cs.map((c) => ({ t: c.rounds, sold: c.sold })), ROUND_GRID).map(r3),
  grid: ROUND_GRID,
  rows: ([["전체", cs], ...types] as [string, Chain[]][]).map(([label, g]) => {
    const pts = endPoints(g, ends, "rounds"), point = stat(pts).map(r3), ci = bootstrap(pts, stat, REPS, SEED).map(([a, b]) => [r3(a), r3(b)]);
    return { label, n: g.length, sold: point.slice(0, -1), soldCI: ci.slice(0, -1), ended: point[last + 1], endedCI: ci[last + 1] };
  }),
};
await mkdir("data", { recursive: true });
await writeFile("data/timing-ci.json", JSON.stringify(out, null, 2) + "\n");
for (const r of out.rows) console.log(r.label, r.n, r.sold.map((v, i) => `${v}[${r.soldCI[i].join("~")}]`).join(" "), "끝남", r.ended, r.endedCI);
console.log(`${((Date.now() - t0) / 1000).toFixed(1)}초`);
