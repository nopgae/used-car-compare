// 도구가 돌려주는 모양(outputSchema). 클라이언트는 도구를 부르기 전에 무엇이 오는지 알고, SDK가 결과를 이 모양과 대조한다.
// 단위와 null의 뜻은 여기 적어 에이전트가 짐작하지 않게 한다.
import { z } from "zod";
import { STATE_LABEL } from "../lib/live.ts";

const n = z.number(), s = z.string();
const won = n.int().describe("원");
const rate = n.min(0).max(1).describe("0~1 비율");
const estimate = z.object({ price: won, low80: won.nullable(), high80: won.nullable() });
const next = n.int().nullable().describe("다음 쪽의 offset. null이면 마지막 쪽");

export const OUTPUT = {
  search_auctions: z.object({
    dataAsOf: s.describe("온비드 목록을 받아 온 시각(한국 시간)"), matched: n.int().describe("조건에 맞는 전체 대수(이 쪽에 담긴 수가 아님)"), offset: n.int(), nextOffset: next,
    notOpenYet: n.int().describe("matched 중 입찰 시작 전인 대수"), maybeSold: n.int().describe("matched 중 앞 회차가 끝나 이미 낙찰됐을 수 있는 대수"),
    cars: z.array(z.object({
      id: s.describe("물건관리번호"), name: s, group: s.nullable(), category: s.nullable(), year: n.nullable(), km: n.nullable(), property: s.nullable(), region: s.nullable(),
      minBid: won.nullable().describe("최저입찰가(원). null이면 비공개"), state: z.enum(Object.values(STATE_LABEL)), bidStart: s.nullable(), bidEnd: s.nullable(), url: s.nullable().describe("온비드 공고 주소. null이면 아직 받지 못함"), rounds: n.int(), lastMinBid: won.nullable(), lastBidEnd: s.nullable(),
      estimate: estimate.nullable().describe("처음 본 때의 추정 낙찰가. null이면 추정 모델이 없는 차"), estimateVoid: s.optional(),
    })),
  }),
  estimate_price: z.object({
    group: s, year: n, km: n, trainedOn: n.int().describe("학습한 낙찰 건수"), estimate, floorAppliedAt: won.nullable(),
    validation: z.looseObject({ medianAbsPctError: rate, within20pct: rate, interval80Coverage: rate }).describe("지난 낙찰로 미리 맞혀 본 결과"),
    caution: s,
  }),
  sale_timing: z.object({
    property: s, items: n.int(), dataEnd: s, method: s,
    cumulativeSold: z.array(z.object({ round: n.int(), share: rate, ci95: z.array(rate).length(2) })),
    endedUnsold: z.object({ share: rate, ci95: z.array(rate).length(2), note: s }),
  }),
  similar_cars: z.object({
    cluster: z.looseObject({ id: n.int(), cars: n.int(), soldAtFirstRoundRate: rate.nullable(), note: s }),
    recentSales: z.object({ asOf: s, rule: s, rows: z.array(z.object({ opened: s, name: s, year: n.nullable(), km: n.nullable(), price: won, property: s.nullable(),
      minBid: won.nullable().describe("그 낙찰의 최저입찰가(원). null이면 비공개"), appraisal: won.nullable().describe("그 차의 감정가(원). null이면 자료에 없음") })) }),
  }),
  query_ontology: z.looseObject({}).describe("인자에 따라 스키마, id 목록, 객체 하나, 연결된 객체 목록 중 하나"),
  search_docs: z.object({ query: s, method: s, hits: z.array(z.looseObject({ file: s, quote: s })) }),
  verify_quote: z.object({ file: s, quote: s, verified: z.literal(true) }),
};

// 모든 도구가 읽기만 하고, 같은 인자로 다시 불러도 아무것도 바뀌지 않는다
export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
