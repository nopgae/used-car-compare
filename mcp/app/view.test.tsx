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
import { CasesTable, Compare, lowCases, nameParts, noticeUrl, priceArgs, RangeBar, Screen, whyNone, type EstimateResult, type SearchResult } from "./View.tsx";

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
  models: { generatedAt: "2026-12-20", groups: [{ group: "쏘나타", n: 500, coef: [20, -0.1, -0.3, 0.002], sd: 0.45, years: [2010, 2015, 2016, 2018, 2020] }] },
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
    expect(renderToStaticMarkup(<CasesTable rows={[{ opened: "2026-11-01", name: "쏘나타", year: 2016, km: 110_000, price: 6_100_000, property: null, minBid: null, appraisal: null }]} />)).toContain("610만원");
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

  it("최저입찰가로 끌어올린 값이면 그렇게 말하고, 사례가 그보다 싸면 그것도 말한다", async () => {
    const free = (await call("estimate_price", { group: "쏘나타", year: 2016, km: 123456 })) as EstimateResult, minBid = free.estimate.price + 500_000;
    const e = (await call("estimate_price", { group: "쏘나타", year: 2016, km: 123456, minBid })) as EstimateResult;
    expect(e.estimate.price).toBe(minBid);
    expect(html(e)).toContain("계산값이 최저입찰가보다 낮아 최저가로 표시했습니다");
    expect(html(free)).not.toContain("최저가로 표시");
    const c = ((await call("search_auctions", {})) as SearchResult).cars[0], page = (x: typeof c) => html({ dataAsOf: "2026-12-20 12:00 KST", matched: 1, offset: 0, nextOffset: null, notOpenYet: 0, maybeSold: 0, cars: [x] });
    expect(page({ ...c, minBid: c.estimate!.price })).toContain("계산값이 최저입찰가보다 낮아 최저가로 표시");
    expect(page(c)).not.toContain("최저가로 표시");
    const sale = (price: number, minBid: number | null = null, appraisal: number | null = null) => ({ price, minBid, appraisal });
    expect(lowCases([sale(310_000, 300_000, 300_000), sale(3_880_000, 3_645_000, 4_500_000), sale(550_000), sale(4_600_000, 4_500_000, 4_500_000)], 4_500_000))
      .toBe("비슷한 차 4건 중 3건은 이 차의 최저입찰가 450만원보다 싸게 팔렸습니다(31만원~388만원). 1건은 감정가부터 그보다 낮았습니다. 1건은 최저입찰가를 감정가보다 낮춰 나왔습니다. 1건은 까닭을 알 수 없습니다.");
    expect([lowCases([sale(310_000), sale(4_600_000), sale(4_700_000)], 4_500_000), lowCases([sale(310_000)], null), lowCases([], 1)]).toEqual([null, null, null]);
  });

  it("막대의 자리는 값에 비례하고, 예상가가 없는 차는 까닭을 한 번만 말한다", async () => {
    const bar = renderToStaticMarkup(<RangeBar e={{ price: 300, low80: 200, high80: 500 }} sold={[100, 400]} floor={250} />);
    for (const style of ["left:25%;width:75%", "left:0%", "left:75%", "left:37.5%", "left:50%"]) expect(bar).toContain(style);
    const s = (await call("search_auctions", {})) as SearchResult, none = s.cars[1], page = html({ ...s, cars: [none] });
    expect(page.split("예상가 없음").length).toBe(2);
    expect(page).toContain("같은 모델의 판매 기록이 부족해 예상가 없음");
    expect(whyNone({ ...none, group: "그랜드스타렉스" })).toContain("특수하게 개조한 차");
    expect(whyNone({ ...none, km: null })).toContain("주행거리가 비어");
    expect(priceArgs({ ...s.cars[0], estimate: null })).toBeNull(); // 구급차에 보통 차 값을 붙이지 않는다
  });

  it("물건명은 번호와 차 이름을 앞에 두고, 줄인 이름은 원래 글을 펼쳐 볼 수 있다", () => {
    const long = "부산광역시 강서구 대저1동 351-32 (주)오토마트 부산보관소(벤틀리 플라잉스퍼/362고3807)";
    expect(nameParts(long)).toEqual({ plate: "362고3807", car: "벤틀리 플라잉스퍼", cut: true });
    expect(nameParts("대구광역시 북구 금호동 416 오토마트 대구보관소 내 보관중인 차량 1대 (10서1394,2018년식,투싼)")).toEqual({ plate: "10서1394", car: "2018년식,투싼", cut: true });
    expect(nameParts("경기도 광주시 도척면 방도리 576-2 오토마트 경기동부보관소 보관 [143마9018, 2018년식 렉서스, 최초등록일: (2023.07.28), 차대번호: 2T2]")).toEqual({ plate: "143마9018", car: "2018년식 렉서스", cut: true });
    expect(nameParts("르노 중형 승용 SM3.Z.E 74cc (41부4820)")).toEqual({ plate: "41부4820", car: "르노 중형 승용 SM3.Z.E 74cc", cut: false });
    expect(nameParts("니로 하이브리드, 220버5557").car).toBe("니로 하이브리드");
    expect(nameParts("[공매][41무7713] 기아자동차 모닝 995cc").car).toBe("[공매] 기아자동차 모닝 995cc");
    const table = renderToStaticMarkup(<CasesTable rows={[{ opened: "2026-11-01", name: long, year: 2016, km: 1, price: 1, property: null, minBid: null, appraisal: null }]} />);
    expect(table.indexOf("362고3807")).toBeLessThan(table.indexOf("부산광역시"));
    expect(table).toContain(long);
  });

  it("낙찰 기록에 없는 연식: 없으면 값을 내지 않고, 드문 연식이면 알림을 보여 준다", async () => {
    const gap = (await call("estimate_price", { group: "쏘나타", year: 2017, km: 50_000 })) as EstimateResult;
    expect(html(gap)).toContain("쏘나타 2017년식은 낙찰 기록이 없어");
    expect((await client.callTool({ name: "estimate_price", arguments: { group: "쏘나타", year: 2024, km: 50_000 } })).isError).toBe(true);
  });
});
