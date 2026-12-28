// MySQL → 정적 사이트용 JSON(public/data). 빌드 직전에 돌린다.
import { mkdir, writeFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { BID_COLS, type BidsFile, type GroupModel, type LiveFile, type ModelsFile } from "../lib/data.ts";
import { isScrap, type CarDetail } from "../lib/detail.ts";
import { fit, MIN_TRAIN, SALES_WHERE, type Sale } from "../lib/estimate.ts";

const db = await mysql.createConnection({ ...dbConfig(), dateStrings: true });
const generatedAt = new Date().toISOString();
const num = (v: unknown) => (v == null ? null : Number(v));

const [bids] = await db.query<mysql.RowDataPacket[]>(
  `SELECT CONCAT(cltr_mng_no, '~', pbct_cdtn_no) id, LEFT(opened_at, 16) opened, name, category, maker, model, model_group,
          is_special, year, mileage_km, displacement_cc, fuel, property_type, appraisal_won, min_bid_won, price_won, bidders, round_no
   FROM bids WHERE status_cd = '0010' AND price_won IS NOT NULL ORDER BY opened_at DESC`,
);
const bidsFile: BidsFile = {
  generatedAt,
  cols: BID_COLS,
  rows: bids.map((b) => [
    b.id, b.opened, b.name, b.category, b.maker, b.model, b.model_group, b.is_special ? 1 : 0, b.year, b.mileage_km,
    b.displacement_cc, b.fuel, b.property_type, num(b.appraisal_won), num(b.min_bid_won), num(b.price_won), b.bidders, b.round_no,
  ]),
};

const [sales] = await db.query<mysql.RowDataPacket[]>(
  `SELECT model_group g, price_won p, year y, mileage_km km, opened_at t FROM bids WHERE ${SALES_WHERE}`,
);
const byGroup = new Map<string, Sale[]>();
for (const s of sales) byGroup.set(s.g, [...(byGroup.get(s.g) ?? []), { price: Number(s.p), year: s.y, km: s.km, soldAt: new Date(`${s.t}Z`) }]);
const groups: GroupModel[] = [...byGroup]
  .filter(([, s]) => s.length >= MIN_TRAIN)
  .map(([group, s]) => ({ group, ...fit(s)! }))
  .map(({ group, n, coef, sd }) => ({ group, n, coef: coef.map((c) => +c.toFixed(6)), sd: +sd.toFixed(4) }))
  .sort((a, b) => a.group.localeCompare(b.group, "ko"));
const modelsFile: ModelsFile = { generatedAt, groups };

// 가장 최근 수집의 목록에 있던 회차만: 뒤 회차까지 미리 공고된 차가 먼저 낙찰되거나 공고가 취소되면 온비드 목록에서 빠지는데,
// 마감 시각만 보면 몇 주 뒤 마감인 그 회차들이 계속 '입찰 중'으로 남는다. 한 번 수집한 행은 last_seen_at이 모두 같다(snapshot.ts).
// 마감 지난 회차도 내보낸다: 빼는 것은 화면·MCP가 볼 때의 시각으로 하고(lib/live.ts openRounds), 앞 회차가 끝난 차인지도 이것으로 안다.
// 되살린 덤프에 onbid_url 칸이 아직 없으면(다음 수집 전) 링크 없이 내보낸다
const [hasUrl] = await db.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM listings LIKE 'onbid_url'");
const [hasScrap] = await db.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM listings LIKE 'scrap_at'");
const [live] = await db.query<mysql.RowDataPacket[]>(
  `SELECT CONCAT(cltr_mng_no, '~', pbct_cdtn_no) id, name, category, model_group, is_special, year, mileage_km, region, org,
          property_type, appraisal_won, min_bid_won, failed_rounds, LEFT(bid_start_at, 16) bid_start, LEFT(bid_end_at, 16) bid_end, img_url, ${hasUrl.length ? "onbid_url" : "NULL onbid_url"},
          predicted_won, predicted_low, predicted_high
   FROM listings WHERE last_seen_at = (SELECT MAX(last_seen_at) FROM listings)
   ORDER BY bid_end_at`,
);
// 마감 전에 폐차 조건을 표시해 둔 회차(details.ts)는 채점하지 않고 따로 센다. 결과가 나온 뒤에 알게 된 것은 성적에 그대로 둔다(docs/adr/0017)
const scrapKnown = hasScrap.length ? "(l.scrap_at IS NOT NULL AND l.scrap_at < b.opened_at)" : "FALSE";
// 예측을 남긴 회차가 낙찰되면 채점한다(같은 물건관리번호+공매조건번호). 예측 뒤 계열이 없어진 회차는 무효라 뺀다(lib/live.ts voidReason)
const [scored] = await db.query<mysql.RowDataPacket[]>(
  `SELECT CONCAT(l.cltr_mng_no, '~', l.pbct_cdtn_no) id, l.name, l.model_group, LEFT(b.opened_at, 16) opened,
          l.predicted_won, l.predicted_low, l.predicted_high, b.price_won, LEFT(l.predicted_at, 16) predicted_at, ${scrapKnown} scrap
   FROM listings l JOIN bids b ON b.cltr_mng_no = l.cltr_mng_no AND b.pbct_cdtn_no = l.pbct_cdtn_no
   WHERE l.predicted_won IS NOT NULL AND l.model_group IS NOT NULL AND b.status_cd = '0010' AND b.price_won IS NOT NULL AND l.predicted_at < b.opened_at
   ORDER BY b.opened_at DESC`,
);
// 되살린 덤프에 car_details가 아직 없으면(첫 수집 전) 빈 채로 내보낸다
const [details] = await db.query<mysql.RowDataPacket[]>("SELECT cltr_mng_no id, etc_note etc, terms_note terms, caution_note cautions, appraisals FROM car_details")
  .catch((e) => { if (e.code === "ER_NO_SUCH_TABLE") return [[]] as [mysql.RowDataPacket[]]; throw e; });
const detailOf = new Map(details.map((d) => [d.id as string, { etc: d.etc, terms: d.terms, cautions: d.cautions, appraisals: d.appraisals } as CarDetail]));
const liveIds = new Set(live.map((l) => l.id.split("~")[0]));
const [runs] = await db.query<mysql.RowDataPacket[]>(
  "SELECT job, LEFT(started_at, 16) at, api_calls, row_count, error FROM ingest_runs ORDER BY id DESC LIMIT 30",
);
const liveFile: LiveFile = {
  generatedAt,
  listings: live.map((l) => {
    const scrap = isScrap(l.name, detailOf.get(l.id.split("~")[0])), price = (v: unknown) => (scrap ? null : num(v));
    return {
    id: l.id, name: l.name, category: l.category, group: l.model_group, special: !!l.is_special, year: l.year, km: l.mileage_km,
    region: l.region, org: l.org, property: l.property_type, appraisal: num(l.appraisal_won), minBid: num(l.min_bid_won),
    failedRounds: l.failed_rounds, bidStart: l.bid_start, bidEnd: l.bid_end, predicted: price(l.predicted_won), low: price(l.predicted_low), high: price(l.predicted_high),
    img: l.img_url, ...(l.onbid_url && { url: l.onbid_url }), ...(scrap && { scrap }),
    };
  }),
  details: Object.fromEntries([...detailOf].filter(([id]) => liveIds.has(id))),
  scored: scored.filter((s) => !s.scrap).map((s) => ({
    id: s.id, name: s.name, group: s.model_group, opened: s.opened, predicted: Number(s.predicted_won), low: Number(s.predicted_low),
    high: Number(s.predicted_high), actual: Number(s.price_won), predictedAt: s.predicted_at,
  })),
  scrapSold: scored.filter((s) => s.scrap).length,
  runs: runs.map((r) => ({ job: r.job, at: r.at, calls: r.api_calls, rows: r.row_count, error: r.error })),
};
await db.end();

await mkdir("public/data", { recursive: true });
for (const [name, data] of [["bids", bidsFile], ["models", modelsFile], ["live", liveFile]] as const) {
  const json = JSON.stringify(data);
  await writeFile(`public/data/${name}.json`, json);
  console.log(`${name}.json ${(json.length / 1024 / 1024).toFixed(1)}MB`);
}
console.log(`낙찰 ${bids.length}건, 모델 계열 ${groups.length}개, 진행 중 ${live.length}건, 채점 ${liveFile.scored.length}건, 폐차 조건 진행 중 ${liveFile.listings.filter((l) => l.scrap).length}건·낙찰 ${liveFile.scrapSold}건`);
