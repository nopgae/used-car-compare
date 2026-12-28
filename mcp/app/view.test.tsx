// MCP Apps 화면: 서버가 규격대로 내주는지, 화면의 숫자가 도구 결과와 같은지, 데이터의 글이 태그로 실행되지 않는지
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import type { Listing } from "../../lib/data.ts";
import { km, won } from "../../lib/format.ts";
import { createServer, type Data } from "../server.ts";
import { buildView } from "./build.ts";
import { CasesTable, Compare, noticeUrl, priceArgs, Screen, type EstimateResult, type SearchResult } from "./View.tsx";

const json = (p: string) => JSON.parse(readFileSync(new URL(`../../${p}`, import.meta.url), "utf8"));
const EVIL = `<img src=x onerror=alert(1)></script><script>alert(2)</script>`;
const listing = (o: Partial<Listing>): Listing => ({
  id: "2026-1200-000001~1", name: "현대 쏘나타 1999cc", category: "승용차", group: "쏘나타", special: false, year: 2016, km: 123456,
  region: "서울특별시", org: "기관", property: "불용품", appraisal: 5_000_000, minBid: 5_120_000, failedRounds: 0,
  bidEnd: "2026-12-22 11:00", predicted: 6_340_000, low: 5_560_000, high: 8_780_000, img: null, ...o,
});
const data: Data = {
  bids: [], bidsAt: "2026-12-20T00:00:00Z",
  live: { generatedAt: "2026-12-20T00:00:00Z", scored: [], runs: [], listings: [listing({}), listing({ id: "2026-1200-000002~1", name: EVIL, group: null, region: EVIL, predicted: null, low: null, high: null })] },
  models: { generatedAt: "2026-12-20", groups: [{ group: "쏘나타", n: 500, coef: [20, -0.1, -0.3, 0.002], sd: 0.45 }] },
  metrics: json("data/metrics.json"), clusters: json("data/clusters.json"), timing: json("data/timing-ci.json"),
};
let client: Client;
beforeAll(async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(async () => data, () => new Date("2026-12-20T03:00:00Z")).connect(a);
  client = new Client({ name: "test", version: "0" });
  await client.connect(b);
});
const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })).structuredContent;
const html = (d: unknown) => renderToStaticMarkup(<Screen data={d} args={{}} host={{}} />);

describe("MCP Apps 화면", () => {
  it("화면이 붙은 도구는 둘이고, 가리키는 자원이 규격의 형식으로 있으며 바깥 주소를 열어 두지 않는다", async () => {
    const { tools } = await client.listTools();
    const withView = tools.filter((t) => t._meta?.ui);
    expect(withView.map((t) => t.name).sort()).toEqual(["estimate_price", "search_auctions"]);
    for (const t of withView) {
      const [c] = (await client.readResource({ uri: (t._meta!.ui as { resourceUri: string }).resourceUri })).contents;
      expect(c.mimeType).toBe("text/html;profile=mcp-app");
      expect(c._meta).toEqual({ ui: { csp: {}, prefersBorder: true } });
      expect((c as { text: string }).text).toMatch(/^<!DOCTYPE html>/);
      expect((c as { text: string }).text).not.toMatch(/<(script|link|img)[^>]+(src|href)=/i);
    }
  });

  it("저장된 view.html이 지금 소스로 묶은 것과 같다(다르면 npm run mcp:app)", async () => {
    expect((await buildView()) === readFileSync(new URL("./view.html", import.meta.url), "utf8")).toBe(true);
  });

  it("화면의 값이 도구 결과와 같다", async () => {
    const s = (await call("search_auctions", {})) as SearchResult, page = html(s), c = s.cars[0];
    expect(page).toContain(`찾은 차 ${s.matched}대`);
    for (const v of [won(c.minBid), won(c.estimate!.price), won(c.estimate!.low80), won(c.estimate!.high80), km(c.km), c.bidEnd!]) expect(page).toContain(v);
    const e = (await call("estimate_price", { group: "쏘나타", year: 2016, km: 123456, minBid: 5_120_000 })) as EstimateResult, view = html(e);
    for (const v of [won(e.estimate.price), won(e.estimate.low80), won(e.estimate.high80), won(e.floorAppliedAt)]) expect(view).toContain(v);
    for (const v of [e.validation.medianAbsPctError, e.validation.within20pct, e.validation.interval80Coverage]) expect(view).toContain(`${(v * 100).toFixed(1)}%`);
    expect(renderToStaticMarkup(<CasesTable rows={[{ opened: "2026-11-01", name: "쏘나타", year: 2016, km: 110_000, price: 6_100_000, property: null }]} />)).toContain("610만원");
  });

  it("데이터의 글은 글자로만 나오고, 온비드가 아닌 주소는 열지 않는다", async () => {
    const s = (await call("search_auctions", {})) as SearchResult;
    const pages = [html(s), renderToStaticMarkup(<Compare cars={[s.cars[0], s.cars[1]]} host={{}} back={() => {}} />)];
    for (const p of pages) { expect(p).toContain("&lt;img src=x"); expect(p).not.toMatch(/<img|<script/); }
    expect(noticeUrl("javascript:alert(1)")).toBeNull();
    expect(noticeUrl("https://www.onbid.co.kr.evil.example/")).toBeNull();
    expect(noticeUrl("https://www.onbid.co.kr/op/x")).toBe("https://www.onbid.co.kr/op/x");
  });

  it("폐차 조건 매각이나 모델 없는 차는 비교에서도 값을 새로 구하지 않는다", async () => {
    const s = (await call("search_auctions", {})) as SearchResult;
    expect(priceArgs(s.cars[0])).toEqual({ group: "쏘나타", year: 2016, km: 123456, minBid: 5_120_000, property: "불용품" });
    expect(priceArgs({ ...s.cars[0], estimateVoid: "폐차 조건" })).toBeNull();
    expect(priceArgs(s.cars[1])).toBeNull();
  });
});
