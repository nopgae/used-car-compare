// 실제 MCP 클라이언트로 서버에 붙어(메모리 전송) 도구 목록과 도구 4개, 잘못된 입력을 확인한다. 네트워크·DB 없음:
// 검증 숫자는 저장소의 data/*.json, 매물·낙찰·모델은 작은 가짜 데이터.
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Bid, Listing } from "../lib/data.ts";
import { cachedFor, createServer, type Data } from "./server.ts";

const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const NOW = new Date("2026-12-20T03:00:00Z"); // 한국 시간 12:00

const listing = (o: Partial<Listing>): Listing => ({
  id: "2026-1200-000001~1", name: "현대 쏘나타 1999cc", category: "승용차", group: "쏘나타", special: false, year: 2016, km: 120000,
  region: "서울특별시", org: "기관", property: "불용품", appraisal: 5_000_000, minBid: 5_000_000, failedRounds: 0,
  bidEnd: "2026-12-22 11:00", predicted: 6_000_000, low: 4_500_000, high: 8_000_000, img: null, ...o,
});
const bid = (o: Partial<Bid>): Bid => ({
  id: "b1", opened: "2026-11-01 11:00", name: "현대 쏘나타", category: "승용차", maker: "현대", model: "쏘나타", group: "쏘나타", special: false,
  year: 2016, km: 110000, cc: 1999, fuel: "휘발유", property: "불용품", appraisal: null, minBid: 4_000_000, price: 6_100_000, bidders: 3, round: null, ...o,
});

const data: Data = {
  bids: [bid({}), bid({ id: "b2", year: 2010 })],
  bidsAt: "2026-12-20T00:00:00Z",
  live: {
    generatedAt: "2026-12-20T00:00:00Z", scored: [], runs: [],
    listings: [
      listing({}),
      listing({ id: "2026-1200-000001~2", bidEnd: "2026-12-29 11:00", minBid: 4_500_000 }), // 같은 차의 다음 회차
      listing({ id: "2026-1200-000002~1", name: "포터 2.5 화물", category: "화물차", group: "포터" }),
      listing({ id: "2026-1200-000003~1", bidEnd: "2026-12-19 11:00" }), // 이미 마감
    ],
  },
  models: { generatedAt: "2026-12-20", groups: [{ group: "쏘나타", n: 500, coef: [20, -0.1, -0.3, 0.002], sd: 0.45, years: [2010, 2014, 2015, 2016, 2017] }] },
  metrics: json("data/metrics.json"), clusters: json("data/clusters.json"), timing: json("data/timing-ci.json"),
};

let client: Client;
beforeAll(async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(async () => data, () => NOW).connect(a);
  client = new Client({ name: "test", version: "0" });
  await client.connect(b);
});

const call = async (name: string, args: Record<string, unknown>) => {
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { isError: !!r.isError, text: r.content[0].text, body: () => JSON.parse(r.content[0].text) };
};

describe("MCP 서버", () => {
  it("도구 7개를 설명·입력 스키마와 함께 알린다", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["estimate_price", "query_ontology", "sale_timing", "search_auctions", "search_docs", "similar_cars", "verify_quote"]);
    for (const t of tools) expect(t.description!.length).toBeGreaterThan(40);
    expect(tools.find((t) => t.name === "estimate_price")!.inputSchema.required).toEqual(["group", "year", "km"]);
  });

  it("낙찰 기록에 없는 연식은 값을 내지 않거나(두 해 이상 새 차, 더 오래된 차) 알림을 붙인다", async () => {
    for (const [tool, year] of [["estimate_price", 2019], ["estimate_price", 2009], ["similar_cars", 2019]] as const) {
      const r = await call(tool, { group: "쏘나타", year, km: 50_000 });
      expect(r.isError, `${tool} ${year}`).toBe(true);
      expect(r.text).toContain("2010~2017년식");
    }
    for (const year of [2018, 2012]) expect((await call("estimate_price", { group: "쏘나타", year, km: 50_000 })).body().caution).toContain("낙찰 기록이 없어");
    expect((await call("estimate_price", { group: "쏘나타", year: 2016, km: 50_000 })).body().caution).not.toContain("기록이 없어");
  });

  it("폐차 조건 매각은 예상가 대신 이유를 주고, 추정을 권하지 않는다", async () => {
    const [x, y] = InMemoryTransport.createLinkedPair(), c = new Client({ name: "test", version: "0" });
    const scrap = listing({ predicted: null, low: null, high: null, scrap: true });
    await createServer(async () => ({ ...data, live: { ...data.live, listings: [scrap] } }), () => NOW).connect(x);
    await c.connect(y);
    const ask = async (name: string, args: Record<string, unknown>) => ((await c.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0].text;
    expect(JSON.parse(await ask("search_auctions", {})).cars[0]).toMatchObject({ estimate: null, estimateVoid: "폐차 조건 매각: 예상가 없음" });
    const o = JSON.parse(await ask("query_ontology", { type: "AuctionItem", id: "2026-1200-000001" }));
    expect(o.actions.map((a: { tool: string }) => a.tool)).toEqual(["similar_cars", "sale_timing"]);
  });

  // 도구 이름·설명·입력·출력 모양은 에이전트와의 약속이다. 바꾸려면 npx vitest run mcp -u 로 스냅샷을 고쳐 차이를 커밋에 남긴다.
  it("도구의 약속이 스냅샷과 같고, 모두 읽기 전용이다", async () => {
    const { tools } = await client.listTools();
    for (const t of tools) {
      expect(t.annotations, t.name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(t.outputSchema?.type, t.name).toBe("object");
    }
    await expect(JSON.stringify(tools.sort((a, b) => a.name.localeCompare(b.name)), (k, v) => (k === "maximum" && v > 2000 && v < 2100 ? "올해+1" : v), 2)).toMatchFileSnapshot("./tools.snap.json");
  });

  it("구조화된 결과가 글과 같은 내용이고, 오류에는 붙지 않는다", async () => {
    await client.listTools(); // 클라이언트 SDK가 이때 받은 출력 스키마로 결과를 검사한다
    const calls: [string, Record<string, unknown>][] = [
      ["search_auctions", {}], ["estimate_price", { group: "쏘나타", year: 2016, km: 120000, minBid: 3_000_000, property: "압류재산" }], ["sale_timing", {}],
      ["similar_cars", { group: "쏘나타", year: 2016, km: 120000 }], ["query_ontology", {}], ["query_ontology", { type: "ModelGroup", id: "쏘나타", link: "items" }], ["search_docs", { query: "검증 방법" }],
    ];
    for (const [name, args] of calls) {
      const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; structuredContent?: unknown };
      expect(r.structuredContent, name).toEqual(JSON.parse(r.content[0].text));
    }
    expect((await client.callTool({ name: "estimate_price", arguments: { group: "벤츠", year: 2016, km: 1 } })).structuredContent).toBeUndefined();
  });

  it("search_auctions: 마감 지난 회차는 빼고 같은 차 회차는 한 줄로 묶는다", async () => {
    const r = await call("search_auctions", { query: "쏘나타", personalOnly: true });
    expect(r.isError).toBe(false);
    const b = r.body();
    expect(b.matched).toBe(1);
    expect(b.cars[0]).toMatchObject({ id: "2026-1200-000001", rounds: 2, minBid: 5_000_000, lastMinBid: 4_500_000, estimate: { price: 6_000_000 } });
    expect((await call("search_auctions", { maxMinBid: 1000 })).isError).toBe(true); // 결과 없음
  });

  it("시작 전인 차와 앞 회차가 끝난 차를 '입찰 중'이라고 하지 않는다", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair(), c2 = new Client({ name: "test", version: "0" });
    const listings = [
      listing({ id: "A~1", bidStart: "2026-12-19 09:00", url: "https://www.onbid.co.kr/x" }), listing({ id: "B~1", bidStart: "2026-12-21 09:00" }),
      listing({ id: "C~1", bidEnd: "2026-12-19 11:00" }), listing({ id: "C~2", bidStart: "2026-12-20 09:00" }),
    ];
    await createServer(async () => ({ ...data, live: { ...data.live, listings } }), () => NOW).connect(a);
    await c2.connect(b);
    const get = async (name: string, args: Record<string, unknown>) => (await c2.callTool({ name, arguments: args })).structuredContent as any;
    const r = await get("search_auctions", {});
    expect([r.matched, r.notOpenYet, r.maybeSold]).toEqual([3, 1, 1]);
    expect(Object.fromEntries(r.cars.map((c: { id: string; state: string }) => [c.id, c.state]))).toEqual({ A: "입찰 중", B: "입찰 시작 전", C: "앞 회차 끝남(낙찰됐을 수 있음)" });
    expect(r.cars.find((c: { id: string }) => c.id === "A").url).toContain("onbid");
    expect((await get("query_ontology", { type: "AuctionItem", id: "C" })).properties.status).toBe("앞 회차 끝남(낙찰됐을 수 있음)");
  });

  it("query_ontology: 물건의 회차·계열을 모으고 관계를 따라가며, 행동은 도구 인자로만 준다", async () => {
    expect(Object.keys((await call("query_ontology", {})).body().schema.objectTypes)).toHaveLength(5);
    const item = (await call("query_ontology", { type: "AuctionItem", id: "2026-1200-000001" })).body();
    expect(item.properties.status).toBe("입찰 중");
    expect(item.links).toMatchObject({ rounds: 2, modelGroup: "쏘나타", propertyType: "불용품" });
    expect(item.actions.map((a: { tool: string }) => a.tool)).toEqual(["estimate_price", "similar_cars", "sale_timing"]);
    expect(item.actions[0].args).toMatchObject({ group: "쏘나타", year: 2016, km: 120000, minBid: 5_000_000 });
    const items = (await call("query_ontology", { type: "ModelGroup", id: "쏘나타", link: "items" })).body();
    expect(items.matched).toBe(4); // 진행 중 물건 2개(1개는 마감) + 낙찰 2건
    expect((await call("query_ontology", { type: "AuctionItem", id: "2026-1200-000001", link: "items" })).isError).toBe(true);
  });

  it("search_auctions: offset으로 다음 쪽을 넘기고 matched는 전체 대수를 준다", async () => {
    const p1 = (await call("search_auctions", { limit: 1 })).body();
    expect([p1.matched, p1.offset, p1.nextOffset, p1.cars.map((c: { id: string }) => c.id)]).toEqual([2, 0, 1, ["2026-1200-000001"]]);
    const p2 = (await call("search_auctions", { limit: 1, offset: p1.nextOffset })).body();
    expect([p2.matched, p2.nextOffset, p2.cars.map((c: { id: string }) => c.id)]).toEqual([2, null, ["2026-1200-000002"]]);
  });

  it("estimate_price: 추정·80% 범위와 검증 숫자를 같이 준다", async () => {
    const b = (await call("estimate_price", { group: "쏘나타", year: 2016, km: 120000, minBid: 3_000_000, property: "압류재산" })).body();
    expect(b.estimate.low80).toBeLessThan(b.estimate.price);
    expect(b.estimate.high80).toBeGreaterThan(b.estimate.price);
    expect(b.validation.medianAbsPctError).toBe(data.metrics.minBidSubset.floorModel.medianApe);
    expect(b.validation.medianAbsPctErrorByWindow).toHaveLength(data.metrics.backtest.length);
    expect(b.validation.property.label).toBe("압류재산");
  });

  it("estimate_price: 모르는 계열은 isError와 비슷한 이름", async () => {
    const r = await call("estimate_price", { group: "쏘나", year: 2016, km: 120000 });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("쏘나타");
  });

  it("sale_timing: 회차별 누적 낙찰 비율과 95% 구간, 없는 유형은 isError", async () => {
    const b = (await call("sale_timing", { property: "파산자산" })).body();
    const row = data.timing.rows.find((x) => x.label === "파산자산")!;
    expect(b.cumulativeSold[0]).toEqual({ round: 1, share: row.sold[0], ci95: row.soldCI[0] });
    expect((await call("sale_timing", {})).body().property).toBe("전체");
    expect((await call("sale_timing", { property: "법원경매" })).isError).toBe(true);
  });

  it("similar_cars: 묶음 하나와 비슷한 낙찰 사례(연식 ±1년)", async () => {
    const b = (await call("similar_cars", { group: "쏘나타", year: 2016, km: 120000 })).body();
    expect(b.cluster.id).toBeGreaterThanOrEqual(1);
    expect(b.recentSales.rows.map((s: { year: number }) => s.year)).toEqual([2016]);
  });

  it("search_docs: 근거 절과 원문 인용을 주고, verify_quote가 원문에 없는 인용은 isError로 거른다", async () => {
    const b = (await call("search_docs", { query: "데이터 누수는 어떻게 막았나요" })).body();
    expect(b.hits[0].id).toBe("docs/METHODS.md#6. 예상 질문과 답 › Q3. 데이터 누수는 어떻게 막았나요?");
    const h = b.hits[0];
    expect((await call("verify_quote", { file: h.file, quote: h.quote })).isError).toBe(false);
    expect((await call("verify_quote", { file: h.file, quote: h.quote.replace(/\d/, "9") + " 그리고 100%" })).isError).toBe(true);
    expect((await call("search_docs", { query: "zzqx" })).isError).toBe(true);
  });

  it("잘못된 입력(연식 문자열)은 isError로 돌려준다", async () => {
    const r = await call("estimate_price", { group: "쏘나타", year: "작년", km: 120000 });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("year");
  });

  it("search_auctions·estimate_price·sale_timing은 낙찰 전체(bids)를 읽지 않는다", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer(() => Promise.reject(new Error("bids를 읽음")), () => NOW, async () => data).connect(a);
    const c = new Client({ name: "light", version: "0" });
    await c.connect(b);
    for (const [name, args] of [["search_auctions", {}], ["estimate_price", { group: "쏘나타", year: 2016, km: 120000 }], ["sale_timing", {}]] as const) {
      expect((await c.callTool({ name, arguments: args })).isError ?? false, name).toBe(false);
    }
  });

  it("cachedFor: 정한 시간 동안 한 번만 읽고, 지나면 다시 읽고, 실패는 기억하지 않는다", async () => {
    let t = 0, n = 0;
    const get = cachedFor(100, async () => { if (++n === 1) throw new Error("끊김"); return n; }, () => t);
    await expect(get()).rejects.toThrow("끊김");
    expect([await get(), await get()]).toEqual([2, 2]);
    t = 100;
    expect(await get()).toBe(3);
  });
});
