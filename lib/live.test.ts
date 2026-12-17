import { expect, test } from "vitest";
import type { Listing } from "./data";
import { byCar, isPersonalCar, photoUrl } from "./live";

const l = (id: string, bidEnd: string | null, minBid: number, extra: Partial<Listing> = {}): Listing => ({
  id, name: "", category: "승용차", group: null, special: false, year: null, km: null, region: null, org: null, property: null,
  appraisal: null, minBid, failedRounds: null, bidEnd, predicted: null, low: null, high: null, img: null, ...extra,
});

test("byCar groups rounds of one item and keeps the earliest closing one", () => {
  const rows = byCar([l("A~3", "2027-01-20 17:00", 60), l("B~1", "2027-01-10 17:00", 500), l("A~1", "2027-01-06 17:00", 80), l("A~2", "2027-01-13 17:00", 70)]);
  expect(rows.map((r) => [r.id, r.rounds, r.minBid, r.lastMinBid])).toEqual([["A~1", 3, 80, 60], ["B~1", 1, 500, 500]]);
});

test("isPersonalCar keeps passenger cars and SUVs, not special or trucks", () => {
  expect([l("a", null, 1), l("b", null, 1, { category: "SUV" }), l("c", null, 1, { special: true }), l("d", null, 1, { category: "화물차" })].map(isPersonalCar))
    .toEqual([true, true, false, false]);
});

test("photoUrl turns a thumbnail into the nth original photo", () => {
  const t = "https://www.onbid.co.kr/x/dnldFile.do?atchFileLstNo=1&atchSn=1&hashCrpsNo=AB&downloadImageKind=THNL_NM";
  expect(photoUrl(t, 3)).toBe("https://www.onbid.co.kr/x/dnldFile.do?atchFileLstNo=1&atchSn=3&hashCrpsNo=AB");
  expect(photoUrl(t.replace("atchSn=1", "atchSn=4"))).toBe("https://www.onbid.co.kr/x/dnldFile.do?atchFileLstNo=1&atchSn=4&hashCrpsNo=AB");
});
