// MySQL → 정적 사이트용 JSON(public/data). 빌드 직전에 돌린다.
import { mkdir, writeFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { BID_COLS, decodeBids, type BidsFile, type LiveFile, type SimilarFile } from "../lib/data.ts";
import { isScrap, type CarDetail } from "../lib/detail.ts";
import { similarSales, yearCheck } from "../lib/estimate.ts";
import { usable, withYears } from "../lib/mlops.ts";
import { MODELS_DIR, siteModels } from "../lib/registry.ts";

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

// 계수는 승격된 버전 그대로 내보낸다: 여기서 다시 학습하지 않는다(docs/MLOPS.md)
const { card, file: modelsFile } = siteModels(MODELS_DIR, generatedAt);
modelsFile.groups = withYears(modelsFile.groups, usable(decodeBids(bidsFile)), card.data.through);

// 가장 최근 수집의 목록에 있던 회차만: 뒤 회차까지 미리 공고된 차가 먼저 낙찰되거나 공고가 취소되면 온비드 목록에서 빠지는데,
// 마감 시각만 보면 몇 주 뒤 마감인 그 회차들이 계속 '입찰 중'으로 남는다. 한 번 수집한 행은 last_seen_at이 모두 같다(snapshot.ts).
// 마감 지난 회차도 내보낸다: 빼는 것은 화면·MCP가 볼 때의 시각으로 하고(lib/live.ts openRounds), 앞 회차가 끝난 차인지도 이것으로 안다.
// 되살린 덤프에 onbid_url 칸이 아직 없으면(다음 수집 전) 링크 없이 내보낸다
const [hasUrl] = await db.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM listings LIKE 'onbid_url'");
const [hasGroup] = await db.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM listings LIKE 'predicted_group'");
const usedGroup = hasGroup.length ? "COALESCE(l.predicted_group, l.model_group)" : "l.model_group"; // 예측할 때 쓴 계열
const [hasScrap] = await db.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM listings LIKE 'scrap_at'");
const [live] = await db.query<mysql.RowDataPacket[]>(
  `SELECT CONCAT(cltr_mng_no, '~', pbct_cdtn_no) id, name, category, model_group, is_special, year, mileage_km, fuel, region, org,
          property_type, appraisal_won, min_bid_won, failed_rounds, LEFT(bid_start_at, 16) bid_start, LEFT(bid_end_at, 16) bid_end, img_url, ${hasUrl.length ? "onbid_url" : "NULL onbid_url"},
          predicted_won, predicted_low, predicted_high, ${usedGroup} used_group
   FROM listings l WHERE last_seen_at = (SELECT MAX(last_seen_at) FROM listings)
   ORDER BY bid_end_at`,
);
// 마감 전에 폐차 조건을 표시해 둔 회차(details.ts)는 채점하지 않고 따로 센다. 결과가 나온 뒤에 알게 된 것은 성적에 그대로 둔다(docs/adr/0017)
const scrapKnown = hasScrap.length ? "(l.scrap_at IS NOT NULL AND l.scrap_at < b.opened_at)" : "FALSE";
// 되살린 덤프에 shadow_predictions가 아직 없으면(첫 수집 전) 비워 둔다
const [[hasShadow]] = await db.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'shadow_predictions'");
const shadowCol = hasShadow.n ? "(SELECT s.predicted_won FROM shadow_predictions s WHERE s.cltr_mng_no = l.cltr_mng_no AND s.pbct_cdtn_no = l.pbct_cdtn_no AND s.predicted_at < b.opened_at)" : "NULL";
// 예측을 남긴 회차가 낙찰되면 채점한다(같은 물건관리번호+공매조건번호). 예측 뒤 계열이 없어진 회차는 무효라 뺀다(lib/live.ts voidReason)
const [scored] = await db.query<mysql.RowDataPacket[]>(
  `SELECT CONCAT(l.cltr_mng_no, '~', l.pbct_cdtn_no) id, l.name, l.category, l.is_special, l.year, l.mileage_km, l.region, l.property_type, l.min_bid_won, l.img_url, ${usedGroup} model_group, LEFT(b.opened_at, 16) opened,
          l.predicted_won, l.predicted_low, l.predicted_high, b.price_won, LEFT(l.predicted_at, 16) predicted_at, ${shadowCol} shadow, ${scrapKnown} scrap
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
    const scrap = isScrap(l.name, detailOf.get(l.id.split("~")[0])), m = l.is_special || l.year === null ? undefined : modelsFile.groups.find((g) => g.group === l.model_group);
    const known = m ? yearCheck(m, l.year) : null, unseen = !scrap && known && !known.ok ? known.note! : null, price = (v: unknown) => (scrap || unseen ? null : num(v));
    return {
    id: l.id, name: l.name, category: l.category, group: l.model_group, special: !!l.is_special, year: l.year, km: l.mileage_km, fuel: l.fuel,
    region: l.region, org: l.org, property: l.property_type, appraisal: num(l.appraisal_won), minBid: num(l.min_bid_won),
    failedRounds: l.failed_rounds, bidStart: l.bid_start, bidEnd: l.bid_end, predicted: price(l.predicted_won), low: price(l.predicted_low), high: price(l.predicted_high),
    img: l.img_url, ...(l.onbid_url && { url: l.onbid_url }), ...(scrap && { scrap }), ...(unseen && { unseen }), ...(l.predicted_won !== null && l.model_group && l.used_group !== l.model_group && { regrouped: true as const }),
    };
  }),
  details: Object.fromEntries([...detailOf].filter(([id]) => liveIds.has(id))),
  scored: scored.filter((s) => !s.scrap).map((s) => ({
    id: s.id, name: s.name, group: s.model_group, opened: s.opened, predicted: Number(s.predicted_won), low: Number(s.predicted_low),
    high: Number(s.predicted_high), actual: Number(s.price_won), predictedAt: s.predicted_at,
    category: s.category, special: !!s.is_special, year: s.year, km: s.mileage_km, region: s.region, property: s.property_type, minBid: num(s.min_bid_won), img: s.img_url,
    ...(s.shadow != null && { shadow: Number(s.shadow) }),
  })),
  scrapSold: scored.filter((s) => s.scrap).length,
  runs: runs.map((r) => ({ job: r.job, at: r.at, calls: r.api_calls, rows: r.row_count, error: r.error })),
};
await db.end();

await mkdir("public/data", { recursive: true });
const similarFile: SimilarFile = {}, sales = decodeBids(bidsFile);
for (const l of liveFile.listings) {
  if (!l.group || l.special || l.year === null || l.km === null) continue;
  similarFile[l.id.split("~")[0]] ??= similarSales(sales, l.group, l.year, l.km).map(({ id, opened, name, year, km, price }) => ({ id, opened, name, year, km, price }));
}
for (const [name, data] of [["bids", bidsFile], ["models", modelsFile], ["live", liveFile], ["similar", similarFile]] as const) {
  const json = JSON.stringify(data);
  await writeFile(`public/data/${name}.json`, json);
  console.log(`${name}.json ${(json.length / 1024 / 1024).toFixed(1)}MB`);
}
console.log(`낙찰 ${bids.length}건, 모델 ${card.version}(계열 ${modelsFile.groups.length}개, ${card.data.through.slice(0, 10)}까지 학습), 진행 중 ${live.length}건, 채점 ${liveFile.scored.length}건, 폐차 조건 진행 중 ${liveFile.listings.filter((l) => l.scrap).length}건·낙찰 ${liveFile.scrapSold}건`);
