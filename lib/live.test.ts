import { expect, test } from "vitest";
import type { Listing, LiveFile } from "./data";
import { byCar, closedItems, collectedAt, findCar, floorNote, isPersonalCar, kstNow, laterNote, liveEstimate, openRounds, photoUrl, roundState, SCRAP_REASON, VOID_REASON, voidReason } from "./live";

const l = (id: string, bidEnd: string | null, minBid: number, extra: Partial<Listing> = {}): Listing => ({
  id, name: "", category: "승용차", group: null, special: false, year: null, km: null, region: null, org: null, property: null,
  appraisal: null, minBid, failedRounds: null, bidEnd, predicted: null, low: null, high: null, img: null, ...extra,
});

test("byCar groups rounds of one item and keeps the earliest closing one", () => {
  const rows = byCar([l("A~3", "2027-01-20 17:00", 60), l("B~1", "2027-01-10 17:00", 500), l("A~1", "2027-01-06 17:00", 80), l("A~2", "2027-01-13 17:00", 70)]);
  expect(rows.map((r) => [r.id, r.rounds, r.minBid, r.lastMinBid])).toEqual([["A~1", 3, 80, 60], ["B~1", 1, 500, 500]]);
  // 마감 시각이 같은 회차는 최저입찰가가 높은 쪽이 앞 회차
  expect(byCar([l("C~2", "2027-01-20 17:00", 60), l("C~1", "2027-01-20 17:00", 80)])[0]).toMatchObject({ id: "C~1", lastMinBid: 60 });
});

test("isPersonalCar keeps passenger cars and SUVs, not special or trucks", () => {
  expect([l("a", null, 1), l("b", null, 1, { category: "SUV" }), l("c", null, 1, { special: true }), l("d", null, 1, { category: "화물차" }), l("e", null, 1, { name: "현대 소형 화물 포터Ⅱ" })].map(isPersonalCar))
    .toEqual([true, true, false, false, false]);
});

test("photoUrl turns a thumbnail into the nth original photo", () => {
  const t = "https://www.onbid.co.kr/x/dnldFile.do?atchFileLstNo=1&atchSn=1&hashCrpsNo=AB&downloadImageKind=THNL_NM";
  expect(photoUrl(t, 3)).toBe("https://www.onbid.co.kr/x/dnldFile.do?atchFileLstNo=1&atchSn=3&hashCrpsNo=AB");
  expect(photoUrl(t.replace("atchSn=1", "atchSn=4"))).toBe("https://www.onbid.co.kr/x/dnldFile.do?atchFileLstNo=1&atchSn=4&hashCrpsNo=AB");
});

test("openRounds drops rounds whose deadline passed in Korean time", () => {
  const now = kstNow(new Date("2027-01-10T08:00:00Z")); // 17:00 KST
  expect(now).toBe("2027-01-10 17:00");
  expect(openRounds([l("A~1", "2027-01-10 16:59", 1), l("A~2", "2027-01-10 17:00", 1), l("B~1", null, 1)], now).map((r) => r.id)).toEqual(["A~2", "B~1"]);
});

test("roundState: a later round is not 'open' once an earlier round has closed, nor before bidding starts", () => {
  const now = "2027-01-10 17:00", ls = [l("A~1", "2027-01-06 17:00", 80), l("A~2", "2027-01-13 17:00", 70), l("B~1", "2027-01-13 17:00", 1, { bidStart: "2027-01-10 17:01" }), l("C~1", "2027-01-13 17:00", 1, { bidStart: "2027-01-10 17:00" }), l("D~1", null, 1)];
  const closed = closedItems(ls, now);
  expect(openRounds(ls, now).map((r) => [r.id, roundState(r, closed, now)])).toEqual([["A~2", "unknown"], ["B~1", "before"], ["C~1", "open"], ["D~1", "open"]]);
});

test("voidReason voids a kept prediction whose model group was later corrected away", () => {
  const kept = l("A~1", null, 13_200_000, { predicted: 13_051_301, low: 8_014_243, high: 21_254_217 });
  expect(voidReason(kept)).toBe(VOID_REASON);
  expect(liveEstimate(kept)).toBeNull();
  expect(voidReason({ ...kept, group: "K5" })).toBeNull();
  expect(voidReason({ ...kept, group: "레이 전기", regrouped: true })).toBe(VOID_REASON);
  expect(liveEstimate({ ...kept, group: "레이 전기", regrouped: true })).toBeNull();
  expect(liveEstimate({ ...kept, group: "K5", unseen: "기록 없음" })).toBeNull();
  expect(voidReason({ ...kept, group: "K5", unseen: "기록 없음" })).toBe("기록 없음");
  expect(liveEstimate({ ...kept, group: "K5" })).toEqual({ price: 13_051_301, low80: 8_014_243, high80: 21_254_217 });
  expect(voidReason(l("B~1", null, 1))).toBeNull(); // 예측이 없으면 무효도 아님
  expect(voidReason(l("C~1", null, 1, { group: "K5", scrap: true }))).toBe(SCRAP_REASON);
});

test("laterNote says which way the later rounds' minimum bid goes", () => {
  const at = (...mins: number[]) => laterNote(byCar(mins.map((m, i) => l(`A~${i}`, `2027-01-0${i + 1} 17:00`, m * 10_000)))[0]);
  expect(at(80)).toBe("");
  expect(at(80, 70, 60)).toBe("이후 2회차 공고됨, 2027-01-03까지 최저입찰가 60만원으로 내려감");
  expect(at(80, 90)).toContain("90만원으로 더 높음");
  expect(at(80, 80)).toContain("최저입찰가 같음");
});

test("collectedAt is the last successful snapshot, not the export time", () => {
  const run = (job: string, at: string, error: string | null = null) => ({ job, at, calls: 1, rows: 1, error });
  const generatedAt = "2026-12-22T06:00:00Z";
  expect(collectedAt({ generatedAt, runs: [run("snapshot", "2026-12-22 14:00", "실패"), run("bids", "2026-12-22 13:59"), run("snapshot", "2026-12-21 09:48")] })).toBe("2026-12-21 09:48");
  expect(collectedAt({ generatedAt, runs: [] })).toBe("2026-12-22 15:00");
});

test("findCar: the first round still open, all rounds closed, sold, or not found", () => {
  const now = "2027-01-10 12:00", scored = [{ id: "S~2", actual: 5 }, { id: "S~1", actual: 4 }] as LiveFile["scored"];
  const listings = [l("A~3", "2027-01-20 17:00", 60), l("A~1", "2027-01-06 17:00", 80), l("A~2", "2027-01-13 17:00", 70), l("B~1", "2027-01-09 17:00", 1)];
  expect(findCar({ listings, scored }, "A", now)).toMatchObject({ kind: "listed", ended: false, car: { id: "A~2" }, rounds: [{ id: "A~1" }, { id: "A~2" }, { id: "A~3" }] });
  expect(findCar({ listings, scored }, "B", now)).toMatchObject({ kind: "listed", ended: true, car: { id: "B~1" } });
  expect(findCar({ listings, scored }, "S", now)).toMatchObject({ kind: "sold", sold: { actual: 5 } });
  expect(findCar({ listings, scored }, "", now)).toEqual({ kind: "missing" });
});

test("예상가가 최저입찰가 이하면 끌어올린 값인지, 규칙 전의 값인지 구분해 말한다", () => {
  expect(floorNote({ predicted: 4_290_000, minBid: 4_290_000 })).toContain("최저입찰가로 올린 값");
  expect(floorNote({ predicted: 7_072_196, minBid: 10_000_000 })).toContain("올리지 않은 값");
  for (const l of [{ predicted: 5, minBid: 4 }, { predicted: null, minBid: 4 }, { predicted: 5, minBid: null }]) expect(floorNote(l)).toBeNull();
});
