// 온톨로지 파일 만들기: 스키마 + 객체 수 + 작은 객체 타입(모델 계열·재산 유형·묶음)의 인스턴스 → data/ontology.json.
// MCP 서버와 같은 데이터(public/data 또는 배포된 사이트 JSON, data/*.json)를 읽고 lib/ontology.ts로 꺼낸다. 새 계산은 없다.
// 물건·회차는 수만 개라 수만 적는다(가져오기는 MCP query_ontology로). npm run ontology
import { writeFileSync } from "node:fs";
import { kstNow } from "../lib/live.ts";
import { buildIndex, getObject, listIds, SCHEMA, type ObjectType } from "../lib/ontology.ts";
import { loadData } from "../mcp/server.ts";

const d = await loadData();
const now = new Date();
const ix = buildIndex(d, kstNow(now));
const small: ObjectType[] = ["ModelGroup", "PropertyType", "SimilarCluster"];
const instances = Object.fromEntries(small.map((t) => [t, listIds(d, ix, t)!.map((id) => {
  const { type: _, actions: __, ...o } = getObject(d, ix, { type: t, id }, now)!;
  return o;
})]));
const out = {
  generatedAt: now.toISOString(),
  dataAsOf: { bids: d.bidsAt, live: d.live.generatedAt, models: d.models.generatedAt, clusters: d.clusters.generatedAt, timing: d.timing.dataEnd },
  schema: SCHEMA,
  counts: {
    AuctionItem: ix.items.size, Round: [...ix.items.values()].reduce((s, it) => s + it.rounds.length, 0),
    ...Object.fromEntries(small.map((t) => [t, instances[t].length])),
  },
  instances,
};
writeFileSync(new URL("../data/ontology.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
console.log(out.counts);
