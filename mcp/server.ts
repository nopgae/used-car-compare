// 공매 시세 MCP 서버(stdio). 에이전트(Claude Code·Claude Desktop 등)가 사이트와 같은 데이터·로직을 도구로 쓴다.
// DB 없이 돈다: data/의 검증 숫자(저장소에 있음)와 사이트 JSON(public/data, 없으면 배포된 사이트에서 받음)만 읽는다.
// 새 모델·새 계산은 없고 lib/의 추정·묶음·회차 로직과 scripts/가 미리 계산한 숫자를 그대로 돌려준다.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { OUTPUT, READ_ONLY } from "./schemas.ts";
import { clusterOf } from "../lib/cluster.ts";
import { decodeBids, type Bid, type BidsFile, type LiveFile, type ModelsFile } from "../lib/data.ts";
import { docIndex } from "../lib/docs.ts";
import { search, verifyQuote, type DocIndex } from "../lib/docsearch.ts";
import { features, floorAt, predict, similarSales, yearCheck } from "../lib/estimate.ts";
import { byCar, closedItems, collectedAt, isPersonalCar, kstNow, liveEstimate, openRounds, roundState, STATE_LABEL, voidReason } from "../lib/live.ts";
import { buildIndex, follow, getObject, linksOf, listIds, OBJECT_TYPES, SCHEMA, type ObjectType } from "../lib/ontology.ts";

type Metrics = typeof import("../data/metrics.json");
type Clusters = typeof import("../data/clusters.json");
type TimingCI = typeof import("../data/timing-ci.json");
export type Data = LightData & { bids: Bid[]; bidsAt: string };
// 낙찰 전체(bids.json, 압축해도 약 2MB)가 필요 없는 도구가 쓰는 것
export type LightData = { live: LiveFile; models: ModelsFile; metrics: Metrics; clusters: Clusters; timing: TimingCI };

const ROOT = new URL("..", import.meta.url);
const SITE_DATA = "https://nopgae.github.io/used-car-compare/data";
const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));

// 사이트 JSON: 로컬에 export해 둔 것이 있으면 그것, 없으면(새 clone) 배포된 사이트의 같은 파일
async function siteJson(name: string) {
  if (existsSync(new URL(`public/data/${name}`, ROOT))) return readJson(`public/data/${name}`);
  const res = await fetch(`${SITE_DATA}/${name}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${SITE_DATA}/${name}을 받지 못했습니다(HTTP ${res.status})`);
  return res.json();
}

export async function loadLight(): Promise<LightData> {
  const [live, models] = await Promise.all([siteJson("live.json"), siteJson("models.json")]);
  return { live, models, metrics: readJson("data/metrics.json"), clusters: readJson("data/clusters.json"), timing: readJson("data/timing-ci.json") };
}

export async function loadData(light: Promise<LightData> = loadLight()): Promise<Data> {
  const [bidsFile, rest] = await Promise.all([siteJson("bids.json") as Promise<BidsFile>, light]);
  return { ...rest, bids: decodeBids(bidsFile), bidsAt: bidsFile.generatedAt };
}

// 한 번 읽은 데이터를 ms 동안 다시 쓴다. 며칠씩 켜 두는 클라이언트에서도 새 공고가 보이게 하고, 실패는 기억하지 않는다.
export function cachedFor<T>(ms: number, load: () => Promise<T>, clock = Date.now): () => Promise<T> {
  let hit: { at: number; value: Promise<T> } | undefined;
  return () => {
    if (!hit || clock() - hit.at >= ms) {
      const mine = { at: clock(), value: load() };
      hit = mine;
      mine.value.catch(() => { if (hit === mine) hit = undefined; });
    }
    return hit.value;
  };
}

// 구조화된 결과와, 그것을 읽지 못하는 클라이언트를 위한 같은 내용의 글을 함께 준다
const ok = (o: Record<string, unknown>) => ({ content: [{ type: "text" as const, text: JSON.stringify(o, null, 2) }], structuredContent: o });
const fail = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });
const r0 = (v: number) => Math.round(v);
const range80 = (p: { price: number; low: number; high: number }) => ({ price: r0(p.price), low80: r0(p.low), high80: r0(p.high) });

// 모르는 모델 계열이면 비슷한 이름을 알려 준다(에이전트가 다시 고를 수 있게)
function unknownGroup(d: LightData, group: string) {
  const names = d.models.groups.map((g) => g.group);
  const q = group.replace(/\s/g, "");
  const close = names.filter((n) => n.includes(q) || (q.length >= 2 && q.includes(n)));
  return fail(`'${group}' 모델 계열에는 추정 모델이 없습니다(낙찰 30건 이상인 국산 계열만 있음, 수입차 없음). `
    + (close.length ? `비슷한 이름: ${close.join(", ")}.` : `있는 계열: ${names.join(", ")}.`));
}

const thisYear = () => new Date().getFullYear();
const carInput = {
  group: z.string().min(1).describe("모델 계열 이름. 예: 쏘나타, 그랜저, 아반떼, 포터, 그랜드스타렉스, 카니발. search_auctions 결과의 group 값을 그대로 쓰면 됨"),
  year: z.number().int().min(1980, "연식은 1980 이상 4자리 숫자로 넣어 주세요").max(thisYear() + 1, "연식이 너무 큽니다").describe("연식(예: 2016)"),
  km: z.number().int().min(0, "주행거리는 0 이상").max(3_000_000, "주행거리가 너무 큽니다").describe("주행거리 km(예: 120000)"),
};

// 화면을 지원하는 클라이언트(MCP Apps)는 도구 결과를 이 화면으로도 보여 준다. 나머지는 _meta를 무시하고 지금처럼 글을 쓴다(docs/MCP-APPS.md)
const VIEW = "ui://onbid-car-auction/view.html";
const WITH_VIEW = { ui: { resourceUri: VIEW } };

export function createServer(getData: () => Promise<Data>, now = () => new Date(), getLight: () => Promise<LightData> = getData) {
  const server = new McpServer({ name: "onbid-car-auction", version: "1.0.0" });
  // csp를 비워 두면 화면은 바깥 주소에 아무것도 요청하지 못한다
  registerAppResource(server, "공매 화면", VIEW, { description: "공매 검색 결과, 낙찰가 추정, 두 차 비교" }, () => ({
    contents: [{ uri: VIEW, mimeType: RESOURCE_MIME_TYPE, text: readFileSync(new URL("./app/view.html", import.meta.url), "utf8"), _meta: { ui: { csp: {}, prefersBorder: true } } }],
  }));

  registerAppTool(server, "search_auctions", {
    _meta: WITH_VIEW, annotations: READ_ONLY, outputSchema: OUTPUT.search_auctions,
    title: "지금 입찰 중인 공매 차량 찾기",
    description: "온비드(공공기관 공매)에 공고된 차량을 찾는다. 마감이 가까운 순. 목록은 dataAsOf에 받은 것이고, 마감이 지난 회차는 뺀다. "
      + "state가 '입찰 중'이 아닌 차도 들어 있다: 아직 입찰 시작 전이거나, 목록을 받은 뒤 앞 회차가 끝나 이미 낙찰됐을 수 있는 차. "
      + "같은 차가 최저입찰가를 낮춘 여러 회차로 한꺼번에 공고되면 한 줄로 묶고 마지막 예정 회차 최저입찰가(lastMinBid)를 같이 준다. "
      + "estimate는 그 회차를 처음 본 때의 추정 낙찰가와 80% 범위(확정 가격 아님, 수입차 등은 null). estimateVoid가 있으면 그 이유로 값이 없는 것이니 estimate_price로 대신 구하지 않는다(폐차 조건 매각은 폐차 값으로 팔린다). "
      + "matched는 조건에 맞는 전체 대수라 '몇 대야?'는 이것으로 답하되 notOpenYet·maybeSold가 0이 아니면 따로 말하고, 목록을 더 보려면 nextOffset을 offset으로 넣어 다시 부른다.",
    inputSchema: {
      query: z.string().optional().describe("모델 계열이나 물건명에 들어간 글자. 예: 쏘나타, 그랜저, 포터, 모닝"),
      yearMin: z.number().int().optional().describe("이 연식 이상"),
      yearMax: z.number().int().optional().describe("이 연식 이하"),
      maxMinBid: z.number().int().positive().optional().describe("최저입찰가 상한(원). 예: 5000000"),
      personalOnly: z.boolean().optional().describe("true면 개인이 탈 만한 승용차·SUV만(구급·순찰 등 특수 개조, 화물·승합 제외)"),
      limit: z.number().int().min(1).max(30).optional().describe("돌려줄 차량 수, 기본 10"),
      offset: z.number().int().min(0).optional().describe("앞에서 건너뛸 차량 수(다음 쪽 보기). 결과의 nextOffset을 그대로 넣으면 됨"),
    },
  }, async ({ query, yearMin, yearMax, maxMinBid, personalOnly, limit = 10, offset = 0 }) => {
    const d = await getLight();
    const q = query?.replace(/\s/g, "").toLowerCase();
    const at = kstNow(now()), closed = closedItems(d.live.listings, at);
    const cars = byCar(openRounds(d.live.listings, at)).filter((c) =>
      (!q || `${c.group ?? ""}${c.name}`.replace(/\s/g, "").toLowerCase().includes(q))
      && (yearMin === undefined || (c.year !== null && c.year >= yearMin))
      && (yearMax === undefined || (c.year !== null && c.year <= yearMax))
      && (maxMinBid === undefined || (c.minBid !== null && c.minBid <= maxMinBid))
      && (!personalOnly || isPersonalCar(c)));
    if (!cars.length) return fail("조건에 맞는 공고 차량이 없습니다. 검색어를 줄이거나 연식·가격 조건을 넓혀 보세요.");
    const count = (s: string) => cars.filter((c) => roundState(c, closed, at) === s).length;
    return ok({
      // matched = 조건에 맞는 전체 대수(쪽과 상관없음). nextOffset이 null이면 마지막 쪽
      dataAsOf: `${collectedAt(d.live)} KST`, matched: cars.length, offset,
      nextOffset: offset + limit < cars.length ? offset + limit : null,
      notOpenYet: count("before"), maybeSold: count("unknown"),
      cars: cars.slice(offset, offset + limit).map((c) => ({
        id: c.id.split("~")[0], name: c.name, group: c.group, category: c.category, year: c.year, km: c.km,
        property: c.property, region: c.region, minBid: c.minBid,
        state: STATE_LABEL[roundState(c, closed, at)], bidStart: c.bidStart ?? null, bidEnd: c.bidEnd, url: c.url ?? null,
        rounds: c.rounds, lastMinBid: c.lastMinBid, lastBidEnd: c.lastBidEnd,
        estimate: liveEstimate(c), ...(voidReason(c) && { estimateVoid: voidReason(c) }),
      })),
    });
  });

  registerAppTool(server, "estimate_price", {
    _meta: WITH_VIEW, annotations: READ_ONLY, outputSchema: OUTPUT.estimate_price,
    title: "공매 낙찰가 추정",
    description: "모델 계열·연식·주행거리로 공공기관 공매 낙찰가를 추정한다(계열별 log 가격 회귀, 사이트 /estimate와 같은 식). "
      + "점추정과 80% 범위, 그리고 지난 낙찰로 미리 맞혀 본 검증 숫자(오차 중앙값 등)를 같이 돌려준다. 최저입찰가를 주면 예측을 그 아래로 내리지 않는다. "
      + "시중 중고차 시세가 아니라 공매 낙찰가다.",
    inputSchema: {
      ...carInput,
      minBid: z.number().int().positive().optional().describe("공고된 최저입찰가(원). 낙찰가는 이보다 낮을 수 없어 예측을 받친다"),
      property: z.string().optional().describe("재산 유형(불용품, 압류재산, 파산자산, 기타일반재산, 공유재산). 주면 그 유형의 과거 오차·치우침도 준다"),
    },
  }, async ({ group, year, km, minBid, property }) => {
    const d = await getLight();
    const m = d.models.groups.find((g) => g.group === group);
    if (!m) return unknownGroup(d, group);
    const known = yearCheck(m, year);
    if (!known.ok) return fail(known.note!);
    const p = floorAt(predict(m, year, km, now()), minBid);
    const v = minBid ? d.metrics.minBidSubset.floorModel : d.metrics.model;
    const byProp = property ? d.metrics.byProperty.find((b) => b.label === property) : undefined;
    return ok({
      group, year, km, trainedOn: m.n, estimate: range80(p), floorAppliedAt: minBid ?? null,
      validation: {
        how: `${d.metrics.split.testFrom}~${d.metrics.split.testTo} 낙찰 ${v.n.toLocaleString()}건을 그 전 데이터로만 학습해 맞혀 봄`
          + (minBid ? "(최저입찰가 하한 적용, 최저입찰가 있는 건만)" : ""),
        medianAbsPctError: v.medianApe, within20pct: v.within20pct, interval80Coverage: v.interval80Coverage,
        medianAbsPctErrorByWindow: d.metrics.backtest.map((b) => ({ window: `${b.testFrom}~${b.testTo}`, value: (minBid ? b.minBidSubset.floorModel : b.model).medianApe })),
        ...(byProp && { property: { label: byProp.label, n: byProp.n, medianAbsPctError: byProp.medianApe, bias: byProp.bias, interval80Coverage: byProp.interval80Coverage, note: "bias +면 이 유형은 비싸게, -면 싸게 예측해 왔음(하한 적용 전 기본 식 기준)" } }),
        ...(property && !byProp && { property: `'${property}' 유형은 검증 표본이 적어 따로 숫자가 없음` }),
      },
      caution: `${known.note ? `${known.note} ` : ""}추정값이다. 지난 검증에서 실제 낙찰가와의 차이(중앙값)가 validation.medianAbsPctError만큼 났다. 차 상태·사고·옵션은 모델에 없다.`,
    });
  });

  server.registerTool("sale_timing", {
    annotations: READ_ONLY, outputSchema: OUTPUT.sale_timing,
    title: "몇 번째 회차에 팔리나(회차별 누적 낙찰 비율)",
    description: "공매 물건이 몇 번째 회차(유찰되면 최저입찰가를 낮춰 다시 공고)까지 낙찰됐는지의 누적 비율과 95% 구간(부트스트랩). "
      + "안 팔리고 끝난 물건을 경쟁 사건으로 따로 센다(Aalen-Johansen). 재산 유형별로 볼 수 있다. '기다리면 더 싸게 살 수 있나'를 판단할 때 쓴다.",
    inputSchema: {
      property: z.string().optional().describe("재산 유형. 비우면 전체. 예: 불용품, 압류재산, 파산자산, 기타일반재산, 공유재산, 국유재산"),
    },
  }, async ({ property }) => {
    const d = await getLight();
    const t = d.timing;
    const row = t.rows.find((r) => r.label === (property || "전체"));
    if (!row) return fail(`'${property}' 유형은 따로 계산하지 않았습니다(물건 100개 이상인 유형만). 있는 유형: ${t.rows.map((r) => r.label).join(", ")}.`);
    return ok({
      property: row.label, items: row.n, dataEnd: t.dataEnd, method: t.method,
      cumulativeSold: t.grid.map((round, i) => ({ round, share: row.sold[i], ci95: row.soldCI[i] })),
      endedUnsold: { share: row.ended, ci95: row.endedCI, note: "수의계약 단계로 넘어가거나 더 공고되지 않고 끝난 비율" },
    });
  });

  server.registerTool("similar_cars", {
    annotations: READ_ONLY, outputSchema: OUTPUT.similar_cars,
    title: "비슷한 차 묶음과 실제 낙찰 사례",
    description: "입력한 차가 속하는 비슷한 차 묶음(차령·주행거리·추정 시세·차종으로 k-평균, 사이트 /estimate와 같은 결과)과 그 묶음의 첫 회차 낙찰률·낙찰가 배율, "
      + "그리고 같은 모델 계열·연식 ±1년·주행거리 ±30%의 최근 실제 낙찰 최대 10건을 돌려준다. 추정값의 근거를 보여 줄 때 쓴다.",
    inputSchema: carInput,
  }, async ({ group, year, km }) => {
    const d = await getData();
    const m = d.models.groups.find((g) => g.group === group);
    if (!m) return unknownGroup(d, group);
    const known = yearCheck(m, year);
    if (!known.ok) return fail(known.note!); // 묶음은 추정 시세로 고르므로 값을 못 내면 고를 수 없다
    const t = now();
    const c = clusterOf(d.clusters, group, features(year, km, t)[1], km, predict(m, year, km, t).price);
    const best = Math.max(...d.clusters.silhouetteByK.map((s) => s.silhouette));
    const sales = similarSales(d.bids, group, year, km);
    return ok({
      cluster: {
        id: c.id + 1, cars: c.n, ageYears: c.age, km: c.km, estimate: c.estimate, categories: c.categories, groups: c.groups,
        soldAtFirstRoundRate: c.soldAtFirstRate, priceToEstimateMedian: c.priceToEstimate, priceToFirstMinBidMedian: c.priceToFirstMinBid,
        note: `묶음 경계가 흐림(실루엣 최고 ${best}, 1에 가까울수록 또렷). 참고용이고 실제 비교는 아래 사례가 낫다.`,
      },
      recentSales: { asOf: d.bidsAt, rule: "같은 계열, 연식 ±1년, 주행거리 ±30%, 최근 순", rows: sales.map((s) => ({ opened: s.opened.slice(0, 10), name: s.name, year: s.year, km: s.km, price: s.price, property: s.property, minBid: s.minBid, appraisal: s.appraisal })) },
    });
  });

  // 온톨로지: 위 도구들이 쓰는 같은 데이터를 객체·관계로 본다(lib/ontology.ts, docs/ONTOLOGY.md). 색인은 데이터마다 한 번 만든다.
  const indexes = new WeakMap<Data, ReturnType<typeof buildIndex>>();
  server.registerTool("query_ontology", {
    annotations: READ_ONLY, outputSchema: OUTPUT.query_ontology,
    title: "공매 데이터 온톨로지 조회(객체 가져오기·관계 따라가기)",
    description: "공매 데이터를 객체 타입 5개(AuctionItem 공매 물건, Round 회차, ModelGroup 모델 계열, PropertyType 재산 유형, SimilarCluster 비슷한 차 묶음)와 관계로 본다. "
      + "type을 비우면 스키마(객체·관계·행동 타입), type만 주면 작은 타입의 id 목록, type+id면 객체 하나(속성·관계·부를 수 있는 도구와 인자), "
      + "type+id+link면 그 관계로 연결된 객체들을 준다(예: AuctionItem의 rounds, ModelGroup의 items). 새 계산은 없고 다른 도구와 같은 값이다. "
      + "actions의 도구(estimate_price·similar_cars·sale_timing)는 실행되지 않으니 필요하면 그 인자로 직접 부른다.",
    inputSchema: {
      type: z.enum(OBJECT_TYPES as [ObjectType, ...ObjectType[]]).optional().describe("객체 타입. 비우면 스키마"),
      id: z.string().optional().describe("객체 id. AuctionItem은 물건관리번호(search_auctions의 id), Round는 물건관리번호~공매조건번호, ModelGroup은 계열 이름, PropertyType은 유형 이름, SimilarCluster는 1~k"),
      link: z.string().optional().describe("따라갈 관계 이름. AuctionItem: rounds·modelGroup·propertyType·cluster, Round: item, ModelGroup·PropertyType: items"),
      limit: z.number().int().min(1).max(30).optional().describe("link로 돌려줄 객체 수, 기본 10"),
      offset: z.number().int().min(0).optional().describe("link 결과에서 건너뛸 수. 결과의 nextOffset을 그대로 넣으면 됨"),
    },
  }, async ({ type, id, link, limit = 10, offset = 0 }) => {
    if (!type) return ok({ schema: SCHEMA });
    const d = await getData();
    const t = now();
    const ix = indexes.get(d) ?? indexes.set(d, buildIndex(d, kstNow(t))).get(d)!;
    if (!id) {
      const ids = listIds(d, ix, type);
      return ids ? ok({ type, count: ids.length, ids }) : fail(`${type}은 수만 개라 목록을 주지 않습니다. id로 가져오세요(AuctionItem id는 search_auctions 결과에 있음).`);
    }
    const obj = getObject(d, ix, { type, id }, t);
    if (!obj) return fail(`${type} '${id}'를 찾지 못했습니다.` + (type === "ModelGroup" || type === "PropertyType" ? ` type만 주고 불러 id 목록을 보세요.` : ""));
    if (!link) return ok({ dataAsOf: { bids: d.bidsAt, live: `${collectedAt(d.live)} KST` }, ...obj });
    const refs = follow(d, ix, { type, id }, link, t);
    if (!refs) return fail(`${type}에는 '${link}' 관계가 없습니다. 있는 관계: ${linksOf(type).join(", ") || "없음"}.`);
    return ok({
      from: { type, id: obj.id }, link, matched: refs.length, offset, nextOffset: offset + limit < refs.length ? offset + limit : null,
      objects: refs.slice(offset, offset + limit).map((r) => getObject(d, ix, r, t)),
    });
  });

  // 저장소 문서 검색(BM25, 모델 없음). 문서는 clone에 있으니 첫 호출 때 한 번 색인한다.
  let docs: DocIndex | undefined;
  const getDocs = () => (docs ??= docIndex(fileURLToPath(ROOT)));
  const DOC_FILES_TEXT = "README.md, docs/METHODS.md, docs/MCP.md, docs/EVAL.md, skills/onbid-auction/SKILL.md";

  server.registerTool("search_docs", {
    annotations: READ_ONLY, outputSchema: OUTPUT.search_docs,
    title: "프로젝트 문서에서 근거 찾기",
    description: `이 프로젝트의 방법·검증·한계·설계 이유를 문서(${DOC_FILES_TEXT})에서 절 단위로 찾는다(BM25 낱말 검색, 모델 없음). `
      + "상위 절마다 파일·제목과 원문 그대로의 인용 문장을 준다. '어떻게 검증했어?', '왜 이 방법을 썼어?', '한계는?' 같은 질문에 쓰고, 답에는 인용을 그대로 옮긴다. "
      + "가격·회차 비율 같은 숫자 자체는 estimate_price·sale_timing이 더 정확하다.",
    inputSchema: {
      query: z.string().min(2, "검색어를 두 글자 이상 넣어 주세요").describe("찾을 내용. 예: 데이터 누수는 어떻게 막았나, 군집이 약한 이유"),
      k: z.number().int().min(1).max(8).optional().describe("돌려줄 절 수, 기본 3"),
    },
  }, async ({ query, k = 3 }) => {
    const hits = search(getDocs(), query, k);
    if (!hits.length) return fail("문서에서 맞는 절을 찾지 못했습니다. 다른 낱말(예: 검증, 오차, 회차, 군집, 한계)로 다시 찾아 보세요.");
    return ok({ query, method: "BM25(절 단위, 한글 조사 떼기)", hits });
  });

  server.registerTool("verify_quote", {
    annotations: READ_ONLY, outputSchema: OUTPUT.verify_quote,
    title: "인용이 문서 원문에 있는지 확인",
    description: "답에 쓰려는 인용이 그 파일 원문의 부분 문자열인지 확인한다(공백·줄바꿈 차이만 허용, 한 절 안에서). search_docs의 quote를 다듬거나 줄였다면 답에 쓰기 전에 이것으로 확인한다.",
    inputSchema: {
      file: z.string().describe(`문서 경로. ${DOC_FILES_TEXT} 중 하나`),
      quote: z.string().min(5, "인용은 다섯 글자 이상").describe("확인할 인용 문장(원문 그대로)"),
    },
  }, async ({ file, quote }) => {
    if (verifyQuote(getDocs(), file, quote)) return ok({ file, quote, verified: true });
    return fail(`'${file}' 원문에 이 인용이 그대로 없습니다. search_docs가 준 quote를 고치지 말고 그대로 쓰거나, 원문에 있는 부분만 잘라 쓰세요.`);
  });

  return server;
}

// 직접 실행할 때만 stdio로 연다(테스트는 createServer를 메모리 전송으로 부름). 데이터는 필요한 도구를 처음 부를 때 읽고 1시간 동안 다시 쓴다.
if (import.meta.main) {
  const HOUR = 3600_000;
  const getLight = cachedFor(HOUR, loadLight), getData = cachedFor(HOUR, () => loadData(getLight()));
  await createServer(getData, undefined, getLight).connect(new StdioServerTransport());
}
