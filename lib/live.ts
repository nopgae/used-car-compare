import type { Listing, LiveFile } from "./data";
import { won } from "./format.ts";

// 개인이 살 만한 차: 승용차·SUV이고 특수 개조(구급·순찰 등)가 아닌 것.
// 원본 차종이 '승용차'인데 물건명은 '소형 화물 포터Ⅱ'인 공고가 있어(에이전트 평가 q07에서 발견) 물건명의 '화물'도 뺀다.
export const isPersonalCar = (l: Pick<Listing, "category" | "special" | "name">) => (l.category === "승용차" || l.category === "SUV") && !l.special && !l.name.includes("화물");

// 한국 시간 "YYYY-MM-DD HH:mm"(bidEnd와 같은 형식). 사이트는 하루 두 번만 갱신되고 예약 실행이 몇 시간씩 늦기도 해
// 그사이 마감이 지난 회차가 남아 있으므로 화면에서 뺀다.
export const kstNow = (d = new Date()) => d.toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(0, 16);
export const openRounds = (ls: Listing[], now: string) => ls.filter((l) => !l.bidEnd || l.bidEnd >= now);

// 화면에 '입찰 중'이라고 말해도 되는지. 목록을 받은 뒤 앞 회차가 마감됐으면 그 차는 이미 낙찰됐을 수 있다(1회차에 84%가 낙찰됨).
// 다음 수집에서 낙찰된 차는 목록에서 빠지고, 유찰된 차는 앞 회차가 빠져 다시 '입찰 중'이 된다.
export type RoundState = "open" | "before" | "unknown";
const itemOf = (l: Listing) => l.id.split("~")[0];
export const closedItems = (ls: Listing[], now: string) => new Set(ls.filter((l) => l.bidEnd && l.bidEnd < now).map(itemOf));
export const roundState = (l: Listing, closed: Set<string>, now: string): RoundState =>
  closed.has(itemOf(l)) ? "unknown" : l.bidStart && l.bidStart > now ? "before" : "open";

// MCP 도구가 회차 상태로 돌려주는 말
export const STATE_LABEL = { open: "입찰 중", before: "입찰 시작 전", unknown: "앞 회차 끝남(낙찰됐을 수 있음)" } as const;

// 회차 순서: 마감 순. 하루에 여러 회차를 여는 공고는 마감 시각이 모두 같게 나오므로 최저입찰가가 높은 쪽을 앞 회차로 본다
const byRound = (a: Listing, b: Listing) => (a.bidEnd ?? "9999").localeCompare(b.bidEnd ?? "9999") || (b.minBid ?? 0) - (a.minBid ?? 0);

export type CarRow = Listing & { rounds: number; lastMinBid: number | null; lastBidEnd: string | null };

// 한 물건이 여러 회차로 동시에 공고된다(압류재산은 최저입찰가를 매주 낮춘 회차를 한꺼번에 올림).
// 물건(물건관리번호)마다 가장 먼저 마감하는 회차 한 줄로 묶고, 마지막 예정 회차의 최저입찰가를 붙인다.
export function byCar(listings: Listing[]): CarRow[] {
  const items = new Map<string, Listing[]>();
  for (const l of listings) {
    const k = l.id.split("~")[0];
    items.set(k, [...(items.get(k) ?? []), l]);
  }
  const end = (l: Listing) => l.bidEnd ?? "9999";
  return [...items.values()]
    .map((rs) => {
      rs.sort(byRound);
      const last = rs[rs.length - 1];
      return { ...rs[0], rounds: rs.length, lastMinBid: last.minBid, lastBidEnd: last.bidEnd };
    })
    .sort((a, b) => end(a).localeCompare(end(b)));
}

// 차 한 대 화면(/car): 주소의 물건관리번호로 찾는다. 목록에 없으면 채점된 낙찰에서 찾고, 거기도 없으면 missing.
export function findCar(d: Pick<LiveFile, "listings" | "scored">, item: string, now: string) {
  const rounds = d.listings.filter((l) => itemOf(l) === item).sort(byRound);
  const sold = d.scored.find((r) => r.id.split("~")[0] === item); // export가 최근 낙찰 순으로 준다
  if (!rounds.length) return sold ? { kind: "sold" as const, sold } : { kind: "missing" as const };
  // 지금 볼 회차: 아직 마감 전인 첫 회차, 모두 마감됐으면 마지막 회차
  const open = openRounds(rounds, now);
  return { kind: "listed" as const, rounds, car: open[0] ?? rounds[rounds.length - 1], ended: !open.length };
}

// 온비드 썸네일 주소 → 같은 공고의 n번째 첨부 원본(사진이면 4000×3000 안팎, 장당 수 MB). 원본은 크기 옵션이 없다.
// n을 빼면 썸네일과 같은 첨부. 1번 첨부가 서류 PDF인 공고도 있어 대표 사진은 이것으로 받는다.
export const thumbSn = (thumb: string) => Number(/[?&]atchSn=(\d+)/.exec(thumb)?.[1] ?? 1);
export const photoUrl = (thumb: string, n = thumbSn(thumb)) =>
  thumb.replace(/&downloadImageKind=THNL_NM$/, "").replace(/([?&]atchSn=)\d+/, `$1${n}`);

// 예측은 처음 계산한 값을 덮지 않는다(마감 전 예측임을 보장). 그 뒤 계열 규칙을 고쳐 계열이 없어진 회차는
// 예측의 근거(그 계열의 모델)가 틀렸으므로 값은 남기되 무효로 본다: 화면은 취소선, 채점·MCP 추정값에서 뺀다.
// 다른 계열로 바뀐 경우(X→Y)는 export가 예측할 때 쓴 계열(listings.predicted_group)과 견줘 regrouped를 붙인다. 채점은 그 값 그대로 한다.
export const VOID_REASON = "계열 오분류로 이 예측은 무효(처음 값은 기록으로 남김)";
// 폐차 조건 매각(lib/detail.ts isScrap)은 내보낼 때부터 예상가를 뺀다(scripts/export.ts).
export const SCRAP_REASON = "폐차 조건 매각: 예상가 없음";
export const voidReason = (l: Pick<Listing, "predicted" | "group" | "scrap" | "unseen" | "regrouped">) => (l.scrap ? SCRAP_REASON : l.unseen ? l.unseen : l.predicted !== null && (!l.group || l.regrouped) ? VOID_REASON : null);
// MCP 도구(search_auctions·query_ontology)가 같은 모양으로 돌려주는 회차 추정값
export const liveEstimate = (l: Listing) =>
  l.predicted === null || voidReason(l) ? null : { price: l.predicted, low80: l.low, high80: l.high };

// 저장된 예상가가 그 회차 최저입찰가 이하일 때 하는 말. 같으면 식의 값이 더 낮아 끌어올린 것이고(floorAt), 더 낮으면 끌어올리는 규칙을 넣기 전(2026-12-17 11시)에 저장한 값이다.
// 저장한 예측은 고치지 않으므로(채점이 처음 값으로 되게) 두 기준을 말로 구분한다
export const floorNote = (l: Pick<Listing, "predicted" | "minBid">) =>
  l.predicted === null || l.minBid === null || l.predicted > l.minBid ? null
    : l.predicted === l.minBid ? "식의 값이 최저입찰가보다 낮아 최저입찰가로 올린 값: 유찰될 수 있음"
    : "식의 값이 최저입찰가보다 낮음: 유찰될 수 있음(2026-12-17 이전에 계산해 최저입찰가로 올리지 않은 값)";

// 온비드 목록을 실제로 받아 온 시각(한국 시간). generatedAt은 JSON을 만든 시각이라, 수집 없이 다시 배포하면 더 새것으로 보인다.
export const collectedAt = (d: Pick<LiveFile, "generatedAt" | "runs">) =>
  d.runs.find((r) => r.job === "snapshot" && !r.error)?.at ?? kstNow(new Date(d.generatedAt));

// 같은 물건의 뒤 회차: 최저입찰가가 얼마가 되도록 이미 공고됐나. 다시 공고하며 값을 올린 물건도 있어 방향을 보고 쓴다.
export function laterNote(c: CarRow): string {
  if (c.rounds < 2) return "";
  const [last, now] = [c.lastMinBid, c.minBid];
  const move = last === null || now === null ? "" : last < now ? `까지 최저입찰가 ${won(last)}으로 내려감` : last > now ? `에는 최저입찰가 ${won(last)}으로 더 높음` : "까지 최저입찰가 같음";
  return `이후 ${c.rounds - 1}회차 공고됨${c.lastBidEnd && move ? `, ${c.lastBidEnd.slice(0, 10)}${move}` : ""}`;
}
