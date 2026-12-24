// 테스트용으로 지어낸 낙찰 자료(2021-01 ~ 2026-12, 세 계열). 실제 공매 자료가 아니다.
import type { Bid } from "./data.ts";

export function fakeBids(n = 9000): Bid[] {
  let seed = 7;
  const rand = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const start = Date.UTC(2021, 0, 1), span = Date.UTC(2026, 11, 20) - start;
  return Array.from({ length: n }, (_, i) => {
    const at = new Date(start + (span * i) / (n - 1)), group = ["모닝", "쏘나타", "포터"][i % 3], age = 3 + Math.floor(rand() * 14);
    const km = 10_000 + Math.floor(rand() * 250_000), noise = Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());
    return {
      id: `t-${i}~1`, opened: at.toISOString().slice(0, 16).replace("T", " "), name: group, category: "승용차", maker: null, model: group, group, special: false,
      year: at.getUTCFullYear() - age, km, cc: null, fuel: null, property: rand() < 0.8 ? "불용품" : "압류재산", appraisal: null, minBid: null,
      price: Math.round(2e7 * Math.exp(-0.1 * age - 0.2 * Math.log(km / 1e5) + 0.3 * noise)), bidders: null, round: null,
    };
  });
}
