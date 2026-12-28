import { describe, expect, it } from "vitest";
import { baseline, features, fit, floorAt, LOT_OR_SCRAP, predict, solve, withMinBid, yearCheck, type Sale } from "./estimate.ts";

describe("solve", () => {
  it("정확히 맞는 선형식을 복원한다", () => {
    const X = [[1, 0], [1, 1], [1, 2], [1, 3]];
    const coef = solve(X, [1, 3, 5, 7]);
    expect(coef[0]).toBeCloseTo(1, 4);
    expect(coef[1]).toBeCloseTo(2, 4);
  });
});

describe("fit / predict", () => {
  // 차령 1년마다 10%, 주행거리 2배마다 약 13% 떨어지는 가상의 시장(노이즈 없음)
  const truth = (year: number, km: number, soldAt: Date) => {
    const [, age, lkm] = features(year, km, soldAt);
    return Math.exp(Math.log(2e7) - 0.1 * age - 0.2 * (lkm - Math.log(1e5)));
  };
  const sales: Sale[] = [];
  for (let i = 0; i < 60; i++) {
    const year = 2008 + (i % 12), km = 30_000 + ((i * 7919) % 200_000), soldAt = new Date(Date.UTC(2019 + (i % 7), i % 12, 1));
    sales.push({ year, km, soldAt, price: truth(year, km, soldAt) });
  }

  it("학습 건수가 모자라면 추정하지 않는다", () => {
    expect(fit(sales.slice(0, 10))).toBeNull();
  });

  it("규칙대로 만든 가격을 되맞힌다", () => {
    const f = fit(sales)!;
    const at = new Date(Date.UTC(2026, 0, 1));
    const p = predict(f, 2016, 80_000, at);
    expect(p.price / truth(2016, 80_000, at)).toBeCloseTo(1, 3);
    expect(p.low).toBeLessThanOrEqual(p.price);
    expect(p.high).toBeGreaterThanOrEqual(p.price);
  });
});

describe("floorAt", () => {
  it("예측·구간을 최저입찰가 아래로 내리지 않고, 최저입찰가가 없으면 그대로 둔다", () => {
    const p = { price: 500, low: 300, high: 800 };
    expect(floorAt(p, 600)).toEqual({ price: 600, low: 600, high: 800 });
    expect(floorAt(p, 200)).toEqual(p);
    expect(floorAt(p, null)).toEqual(p);
  });
});

describe("withMinBid", () => {
  it("최저입찰가에 비례하는 가격을 되맞힌다", () => {
    const sales: Sale[] = Array.from({ length: 40 }, (_, i) => {
      const minBid = 1e6 * (1 + (i % 9)), soldAt = new Date(Date.UTC(2019 + (i % 6), i % 12, 1));
      return { year: 2010 + (i % 8), km: 50_000 + i * 3_000, soldAt, minBid, price: 1.5 * minBid };
    });
    const f = fit(sales, withMinBid)!;
    expect(f.coef[4]).toBeCloseTo(1, 3);
  });
});

describe("baseline", () => {
  it("연식 ±2년 평균, 없으면 null", () => {
    const s = (year: number, price: number): Sale => ({ year, price, km: 1, soldAt: new Date() });
    expect(baseline([s(2010, 100), s(2012, 200), s(2015, 999)], 2011)).toBe(150);
    expect(baseline([s(2000, 100)], 2011)).toBeNull();
  });
});

describe("LOT_OR_SCRAP", () => {
  it("여러 대 묶음·폐차 조건 매각을 가려낸다", () => {
    for (const name of [
      "기아자동차 중형 승용 카렌스 1,998cc 외 31대", "을로운수/5대/광주77바3508", "아반떼,쏘나타(아반떼 3대, 소나타 15대 총18대)",
      "현대자동차 소나타 YF 등 84대 불용 공용차량", "경찰작전버스 3,907cc 2대 일괄매각", "[폐차조건부 매각] 스파크 EV",
    ]) expect(LOT_OR_SCRAP.test(name), name).toBe(true);
    for (const name of ["기아자동차 대형 승용 카니발 2,199cc", "봉고Ⅲ 1톤", "현대 중형차 그랜드스타렉스 2497cc", "에이엠5톤 압축식진개차"])
      expect(LOT_OR_SCRAP.test(name), name).toBe(false);
  });
});

it("yearCheck: 기록에 없는 연식은 두 해 이상 새 차·더 오래된 차면 막고, 한 해 새 차·빈 연식이면 알린다", () => {
  const m = { group: "토스카", years: [2006, 2007, 2009, 2010] };
  expect([2005, 2006, 2008, 2010, 2011, 2012, 2019].map((y) => [y, yearCheck(m, y).ok, yearCheck(m, y).note !== null])).toEqual([
    [2005, false, true], [2006, true, false], [2008, true, true], [2010, true, false], [2011, true, true], [2012, false, true], [2019, false, true]]);
  expect(yearCheck({ group: "토스카" }, 2019)).toEqual({ ok: true, note: null });
});
