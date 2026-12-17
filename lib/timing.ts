// 회수 시점: 같은 물건(물건관리번호)의 공매 회차를 개찰일 순서로 이어 붙여 "몇 번째 회차·며칠 만에 낙찰됐나"를 센다.
// 원본 round_no는 기관마다 매기는 방식이 달라(통산 회차 등) 쓰지 않는다.

export type RoundRow = { item: string; status: string; minBid: number | null; at: string }; // at: "YYYY-MM-DD HH:MM:SS"
export type Chain = {
  item: string;
  rounds: number;          // 낙찰된 회차(1 = 첫 회차), 안 팔렸으면 지금까지 열린 회차 수
  days: number;            // 첫 회차 개찰일 → 낙찰(또는 마지막) 회차 개찰일
  sold: boolean;
  start: string;           // 첫 회차 개찰일
  firstMinBid: number | null;
  saleMinBid: number | null;
  cuts: number[];          // 유찰 뒤 다음 회차 최저입찰가 인하율(0.1 = 10% 인하)
};

const SOLD = "0010", FAILED = new Set(["0011", "0009"]); // 0009 수의계약가능: 유찰 뒤 단계라 안 팔린 회차로 본다
const DAY = 86400_000;
const time = (at: string) => Date.parse(`${at.replace(" ", "T")}Z`);

// rows는 물건별로 모여 있고 물건 안에서 개찰일·공매조건번호 순으로 정렬돼 있어야 한다.
// 실제로 열린 회차는 낙찰·유찰뿐이다. 취소(0012)는 낙찰 뒤 미리 잡혀 있던 회차가 취소된 것이 많아 회차로 세지 않지만,
// 유찰 다음 회차의 최저입찰가를 읽을 때는 미리 공고된 값이라 쓴다. 여러 번 낙찰된 물건(대금 미납 재공매 등)은 첫 낙찰까지만 본다.
export function chains(rows: RoundRow[]): Chain[] {
  const out: Chain[] = [];
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && rows[j].item === rows[i].item) j++;
    const all = rows.slice(i, j);
    i = j;
    const held = all.filter((r) => r.status === SOLD || FAILED.has(r.status));
    if (!held.length) continue;
    const sale = held.findIndex((r) => r.status === SOLD);
    const end = sale >= 0 ? sale : held.length - 1;
    const cuts: number[] = [];
    for (let k = 0; k < all.length - 1; k++) {
      const a = all[k], b = all[k + 1];
      if (FAILED.has(a.status) && a.minBid && b.minBid && (sale < 0 || time(a.at) < time(held[sale].at))) cuts.push(1 - b.minBid / a.minBid);
    }
    out.push({
      item: held[0].item, rounds: end + 1, days: Math.round((time(held[end].at) - time(held[0].at)) / DAY),
      sold: sale >= 0, start: held[0].at, firstMinBid: held[0].minBid, saleMinBid: sale >= 0 ? held[sale].minBid : null, cuts,
    });
  }
  return out;
}

// 카플란-마이어: 아직 안 팔린 물건(중도 절단)도 "그때까지는 안 팔렸다"는 정보로 쓴다.
// grid의 각 t에 대해 "t 이하에서 낙찰됐을 누적 확률"을 돌려준다. 같은 t에서는 낙찰을 절단보다 먼저 센다.
export function cumulativeSold(points: { t: number; sold: boolean }[], grid: number[]): number[] {
  const times = [...new Set(points.filter((p) => p.sold).map((p) => p.t))].sort((a, b) => a - b);
  let surv = 1;
  const steps: [number, number][] = [];
  for (const t of times) {
    const atRisk = points.filter((p) => p.t >= t).length;
    const events = points.filter((p) => p.sold && p.t === t).length;
    surv *= 1 - events / atRisk;
    steps.push([t, 1 - surv]);
  }
  return grid.map((g) => steps.filter(([t]) => t <= g).at(-1)?.[1] ?? 0);
}
