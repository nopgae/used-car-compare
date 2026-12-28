// 공매 데이터 온톨로지: 객체 타입 5개, 관계(링크) 타입 4개, 행동(Action) 타입 3개(docs/ONTOLOGY.md).
// 새 계산은 없다. MCP 서버가 이미 읽는 데이터(낙찰·진행 중 공매·모델·묶음·회차 비율·검증 숫자)에서 객체를 꺼내고 관계를 따라간다.
// 행동은 이미 있는 MCP 도구(estimate_price·similar_cars·sale_timing)를 그 객체 값으로 부를 인자를 돌려줄 뿐 실행하지 않는다.
import { clusterOf, type ClusterLookup } from "./cluster.ts";
import type { Bid, GroupModel, Listing } from "./data.ts";
import { features, predict, yearCheck } from "./estimate.ts";
import { closedItems, liveEstimate, roundState, STATE_LABEL, voidReason } from "./live.ts";

export const SCHEMA = {
  objectTypes: {
    AuctionItem: { label: "공매 물건", key: "물건관리번호", source: "bids.json(낙찰)·live.json(진행 중 공매)", properties: ["name", "category", "group", "year", "km", "property", "region", "org", "status"] },
    Round: { label: "회차", key: "물건관리번호~공매조건번호", source: "bids.json(낙찰한 회차)·live.json(공고된 회차)", properties: ["status", "date", "minBid", "price", "appraisal", "bidders", "estimate", "estimateVoid"] },
    ModelGroup: { label: "모델 계열", key: "계열 이름(예: 쏘나타)", source: "물건의 group 값, 추정 모델은 models.json", properties: ["trainedOn"] },
    PropertyType: { label: "재산 유형", key: "이름(예: 불용품, 압류재산)", source: "물건의 property 값, timing-ci.json·metrics.json의 유형별 행", properties: ["saleTiming", "validation"] },
    SimilarCluster: { label: "비슷한 차 묶음", key: "1~k", source: "clusters.json", properties: ["cars", "ageYears", "km", "estimate", "categories", "groups", "soldAtFirstRoundRate", "priceToEstimateMedian"] },
  },
  linkTypes: [
    { name: "rounds", from: "AuctionItem", to: "Round", many: true, inverse: "item" },
    { name: "modelGroup", from: "AuctionItem", to: "ModelGroup", inverse: "items" },
    { name: "propertyType", from: "AuctionItem", to: "PropertyType", inverse: "items" },
    { name: "cluster", from: "AuctionItem", to: "SimilarCluster", note: "similar_cars와 같은 규칙(오늘 기준 차령·추정 시세). 추정 모델이 있는 계열이고 연식·주행거리가 있을 때만" },
  ],
  actionTypes: [
    { name: "estimate_price", on: ["AuctionItem", "ModelGroup"], tool: "estimate_price", readOnly: true, note: "모델 계열은 연식·주행거리를 채워 부른다" },
    { name: "similar_cars", on: ["AuctionItem"], tool: "similar_cars", readOnly: true },
    { name: "sale_timing", on: ["PropertyType", "AuctionItem"], tool: "sale_timing", readOnly: true },
  ],
} as const;

export type ObjectType = keyof typeof SCHEMA.objectTypes;
export const OBJECT_TYPES = Object.keys(SCHEMA.objectTypes) as ObjectType[];
// 그 타입에서 따라갈 수 있는 관계 이름(정방향과 역방향)
export const linksOf = (type: ObjectType): string[] => SCHEMA.linkTypes.flatMap((l): string[] =>
  [...(l.from === type ? [l.name] : []), ...(l.to === type && "inverse" in l ? [l.inverse] : [])]);

type Cluster = { id: number; n: number; age: number; km: number; estimate: number; categories: unknown; groups: unknown; soldAtFirstRate: number; priceToEstimate: number };
type TimingRow = { label: string; n: number };
type PropMetric = { label: string; n: number; medianApe: number; bias: number; interval80Coverage: number };
export type OntologyData = {
  bids: Bid[]; live: { listings: Listing[] }; models: { groups: GroupModel[] };
  clusters: ClusterLookup<Cluster>; timing: { rows: TimingRow[] }; metrics: { byProperty: PropMetric[] };
};

type Round = { id: string; status: "낙찰" | "마감(결과 전)" | (typeof STATE_LABEL)[keyof typeof STATE_LABEL]; date: string | null; minBid: number | null; price: number | null;
  appraisal: number | null; bidders: number | null; estimate: { price: number; low80: number | null; high80: number | null } | null; estimateVoid?: string };
type Entry = { r: Round; row: Bid | Listing };
type Item = { id: string; latest: Bid | Listing; rounds: Round[] };
type Index = { items: Map<string, Item>; byGroup: Map<string, string[]>; byProperty: Map<string, string[]> };

// 배열을 새로 만들지 않고 덧붙인다: 불용품 하나에 물건이 3만 개 넘어, 매번 복사하면 색인에 몇 초가 걸린다
function push<V>(m: Map<string, V[]>, k: string | null, v: V) {
  if (!k) return;
  const a = m.get(k);
  if (a) a.push(v); else m.set(k, [v]);
}

// 회차(물건관리번호~공매조건번호)를 물건(물건관리번호)마다 모은다. 진행 중이던 회차가 낙찰돼 bids에도 있으면 낙찰 줄이 덮는다.
export function buildIndex(d: OntologyData, nowKst: string): Index {
  const rounds = new Map<string, Entry>(), closed = closedItems(d.live.listings, nowKst);
  for (const l of d.live.listings) rounds.set(l.id, { row: l, r: {
    id: l.id, status: !l.bidEnd || l.bidEnd >= nowKst ? STATE_LABEL[roundState(l, closed, nowKst)] : "마감(결과 전)", date: l.bidEnd, minBid: l.minBid, price: null,
    appraisal: l.appraisal, bidders: null, estimate: liveEstimate(l), ...(voidReason(l) && { estimateVoid: voidReason(l)! }),
  } });
  for (const b of d.bids) rounds.set(b.id, { row: b, r: {
    id: b.id, status: "낙찰", date: b.opened, minBid: b.minBid, price: b.price, appraisal: b.appraisal, bidders: b.bidders, estimate: null,
  } });
  const groups = new Map<string, Entry[]>();
  for (const e of rounds.values()) push(groups, e.r.id.split("~")[0], e);
  const items = new Map<string, Item>(), byGroup = new Map<string, string[]>(), byProperty = new Map<string, string[]>();
  for (const [id, es] of groups) {
    es.sort((a, b) => (a.r.date ?? "9999").localeCompare(b.r.date ?? "9999"));
    const latest = es[es.length - 1].row;
    items.set(id, { id, latest, rounds: es.map((e) => e.r) });
    push(byGroup, latest.group, id);
    push(byProperty, latest.property, id);
  }
  return { items, byGroup, byProperty };
}

export type Ref = { type: ObjectType; id: string };
export type Obj = { type: ObjectType; id: string; properties: Record<string, unknown>; links: Record<string, unknown>; actions: { tool: string; args: Record<string, unknown> }[] };

export function getObject(d: OntologyData, ix: Index, ref: Ref, now: Date): Obj | null {
  const { type, id } = ref;
  if (type === "AuctionItem") {
    const it = ix.items.get(id.split("~")[0]);
    if (!it) return null;
    const l = it.latest as Partial<Listing> & Bid;
    const sold = it.rounds.some((r) => r.status === "낙찰");
    const model = l.group ? d.models.groups.find((g) => g.group === l.group) : undefined;
    const c = clusterRef(d, l, now);
    const open = it.rounds.find((r) => r.status !== "낙찰" && r.status !== "마감(결과 전)");
    const actions: Obj["actions"] = [];
    if (model && l.year && l.km !== null) {
      if (!l.scrap) actions.push({ tool: "estimate_price", args: { group: l.group, year: l.year, km: l.km, ...(open?.minBid && { minBid: open.minBid }), ...(l.property && { property: l.property }) } });
      actions.push({ tool: "similar_cars", args: { group: l.group, year: l.year, km: l.km } });
    }
    if (l.property && d.timing.rows.some((r) => r.label === l.property)) actions.push({ tool: "sale_timing", args: { property: l.property } });
    return {
      type, id: it.id,
      properties: { name: l.name, category: l.category, group: l.group, year: l.year, km: l.km, property: l.property, region: l.region ?? null, org: l.org ?? null,
        status: open ? open.status : sold ? "낙찰" : "마감(결과 전)" }, // 낙찰된 물건이 같은 번호로 다시 공고되기도 해 열린 회차가 먼저
      links: { rounds: it.rounds.length, modelGroup: l.group, propertyType: l.property, cluster: c?.id ?? null },
      actions,
    };
  }
  if (type === "Round") {
    const it = ix.items.get(id.split("~")[0]);
    const r = it?.rounds.find((x) => x.id === id);
    if (!it || !r) return null;
    const { id: _, ...properties } = r;
    return { type, id, properties, links: { item: it.id }, actions: [] };
  }
  if (type === "ModelGroup") {
    const items = ix.byGroup.get(id);
    const model = d.models.groups.find((g) => g.group === id);
    if (!items && !model) return null;
    return {
      type, id, properties: { trainedOn: model?.n ?? null },
      links: { items: items?.length ?? 0 },
      actions: model ? [{ tool: "estimate_price", args: { group: id, year: "<연식>", km: "<주행거리>" } }] : [],
    };
  }
  if (type === "PropertyType") {
    const items = ix.byProperty.get(id);
    const t = d.timing.rows.find((r) => r.label === id);
    const m = d.metrics.byProperty.find((b) => b.label === id);
    if (!items && !t) return null;
    return {
      type, id,
      properties: { saleTiming: t ? { items: t.n, note: "sale_timing 계산에 들어간 물건 수(첫 회차 2018-04 이후)" } : null, validation: m ? { n: m.n, medianAbsPctError: m.medianApe, bias: m.bias, interval80Coverage: m.interval80Coverage } : null },
      links: { items: items?.length ?? 0 },
      actions: t ? [{ tool: "sale_timing", args: { property: id } }] : [],
    };
  }
  const c = d.clusters.clusters.find((x) => String(x.id + 1) === id);
  if (!c) return null;
  return {
    type, id,
    properties: { cars: c.n, ageYears: c.age, km: c.km, estimate: c.estimate, categories: c.categories, groups: c.groups,
      soldAtFirstRoundRate: c.soldAtFirstRate, priceToEstimateMedian: c.priceToEstimate },
    links: {}, actions: [],
  };
}

function clusterRef(d: OntologyData, l: Bid | Listing, now: Date) {
  const model = l.group ? d.models.groups.find((g) => g.group === l.group) : undefined;
  if (!model || !l.group || !l.year || l.km === null || !yearCheck(model, l.year).ok) return null;
  const c = clusterOf(d.clusters, l.group, features(l.year, l.km, now)[1], l.km, predict(model, l.year, l.km, now).price);
  return { id: String(c.id + 1) };
}

// 관계 하나를 따라가 연결된 객체의 참조를 돌려준다(최근 것부터). 없는 관계면 null.
export function follow(d: OntologyData, ix: Index, ref: Ref, link: string, now: Date): Ref[] | null {
  const { type, id } = ref;
  const it = ix.items.get(id.split("~")[0]);
  const recent = (ids: string[]) => ids.slice().sort((a, b) => (ix.items.get(b)!.rounds.at(-1)?.date ?? "").localeCompare(ix.items.get(a)!.rounds.at(-1)?.date ?? ""));
  if (type === "AuctionItem" && it) {
    if (link === "rounds") return it.rounds.slice().reverse().map((r) => ({ type: "Round", id: r.id }));
    if (link === "modelGroup") return it.latest.group ? [{ type: "ModelGroup", id: it.latest.group }] : [];
    if (link === "propertyType") return it.latest.property ? [{ type: "PropertyType", id: it.latest.property }] : [];
    if (link === "cluster") { const c = clusterRef(d, it.latest, now); return c ? [{ type: "SimilarCluster", id: c.id }] : []; }
  }
  if (type === "Round" && link === "item" && it) return [{ type: "AuctionItem", id: it.id }];
  if (type === "ModelGroup" && link === "items") return recent(ix.byGroup.get(id) ?? []).map((x) => ({ type: "AuctionItem", id: x }));
  if (type === "PropertyType" && link === "items") return recent(ix.byProperty.get(id) ?? []).map((x) => ({ type: "AuctionItem", id: x }));
  return null;
}

// 작은 객체 타입(모델 계열·재산 유형·묶음)의 전체 목록. 물건·회차는 수만 개라 id로만 가져온다.
export function listIds(d: OntologyData, ix: Index, type: ObjectType): string[] | null {
  if (type === "ModelGroup") return [...new Set([...ix.byGroup.keys(), ...d.models.groups.map((g) => g.group)])].sort();
  if (type === "PropertyType") return [...ix.byProperty.keys()].sort();
  if (type === "SimilarCluster") return d.clusters.clusters.map((c) => String(c.id + 1));
  return null;
}
