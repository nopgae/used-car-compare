import type { RowDataPacket } from "mysql2";
import { db } from "../../lib/db";
import { median } from "../../lib/compare";
import { fit, predict, SALES_WHERE, type Fit, type Sale } from "../../lib/estimate";
import { chains, cumulativeSold, type Chain } from "../../lib/timing";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const START = "2018-04-01"; // 수집 시작(2018-01) 전에 첫 회차가 있었던 물건을 빼려고 3개월 띄운다
const ACTIVE_DAYS = 60;     // 마지막 회차가 수집 끝에서 이 안이면 '아직 진행 중'으로 본다
const ROUNDS = [1, 2, 3, 4, 5, 6, 8, 10];
const DAYS = [0, 7, 14, 30, 60, 90, 180];

const km = (cs: Chain[], grid: number[], by: "rounds" | "days") => cumulativeSold(cs.map((c) => ({ t: c[by], sold: c.sold })), grid);

function CurveRow({ label, cs, grid, by }: { label: string; cs: Chain[]; grid: number[]; by: "rounds" | "days" }) {
  return (
    <tr>
      <td>{label}</td><td className="num">{cs.length.toLocaleString()}</td>
      {km(cs, grid, by).map((v, i) => <td key={i} className="num">{pct(v)}</td>)}
    </tr>
  );
}

export default async function TimingPage() {
  const [[rows], [sales]] = await Promise.all([
    db.query<RowDataPacket[]>(
      `SELECT cltr_mng_no item, status_cd status, min_bid_won min_bid, opened_at at, property_type pt, model_group g, year y, mileage_km km,
              is_special sp, name FROM bids ORDER BY cltr_mng_no, opened_at, pbct_cdtn_no`,
    ),
    db.query<RowDataPacket[]>(`SELECT model_group g, price_won p, year y, mileage_km km, opened_at t FROM bids WHERE ${SALES_WHERE}`),
  ]);
  const all = chains(rows.map((r) => ({ item: r.item, status: r.status, minBid: r.min_bid === null ? null : Number(r.min_bid), at: r.at })));
  const cs = all.filter((c) => c.start >= START);
  const first = new Map<string, RowDataPacket>();
  for (const r of rows) if (!first.has(r.item)) first.set(r.item, r);

  const dataEnd = rows.reduce((m, r) => (r.at > m ? r.at : m), "");
  const sold = cs.filter((c) => c.sold);
  const activeFrom = new Date(Date.parse(`${dataEnd.replace(" ", "T")}Z`) - ACTIVE_DAYS * 86400_000).toISOString().slice(0, 10);
  const unsold = cs.filter((c) => !c.sold);
  const lastAt = (c: Chain) => new Date(Date.parse(`${c.start.replace(" ", "T")}Z`) + c.days * 86400_000).toISOString().slice(0, 10);
  const active = unsold.filter((c) => lastAt(c) >= activeFrom).length;
  const cuts = cs.flatMap((c) => c.cuts);
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))];

  // 재산유형별(100건 이상)
  const byType = new Map<string, Chain[]>();
  for (const c of cs) {
    const t = first.get(c.item)?.pt ?? "미상";
    byType.set(t, [...(byType.get(t) ?? []), c]);
  }
  const types = [...byType].filter(([, v]) => v.length >= 100).sort((a, b) => b[1].length - a[1].length);

  // 첫 최저입찰가 ÷ 추정 시세. 정보가 새지 않게 그해 1월 1일 전 낙찰로만 학습한 모델로 추정한다(해마다 다시 학습).
  const salesRows = sales.map((s) => ({ g: s.g as string, sale: { price: Number(s.p), year: s.y, km: s.km, soldAt: new Date(`${s.t}Z`) } as Sale }));
  const fitsByYear = new Map<number, Map<string, Fit | null>>();
  const fitsFor = (year: number) => {
    if (!fitsByYear.has(year)) {
      const cut = new Date(Date.UTC(year, 0, 1)), byGroup = new Map<string, Sale[]>();
      for (const { g, sale } of salesRows) if (sale.soldAt < cut) byGroup.set(g, [...(byGroup.get(g) ?? []), sale]);
      fitsByYear.set(year, new Map([...byGroup].map(([g, s]) => [g, fit(s)])));
    }
    return fitsByYear.get(year)!;
  };
  const priced = cs.filter((c) => c.start >= "2019-01-01" && c.firstMinBid).flatMap((c) => {
    const r = first.get(c.item)!;
    const f = r.g && !r.sp && r.y && r.km !== null ? fitsFor(+c.start.slice(0, 4)).get(r.g) : null;
    return f ? [{ c, ratio: c.firstMinBid! / predict(f, r.y, r.km, new Date(`${c.start.replace(" ", "T")}Z`)).price }] : [];
  });
  const bands: [string, number, number][] = [["0.6배 미만", 0, 0.6], ["0.6~0.9배", 0.6, 0.9], ["0.9~1.2배", 0.9, 1.2], ["1.2배 이상", 1.2, Infinity]];

  return (
    <>
      <h1>낙찰까지 걸리는 회차와 기간</h1>
      <p className="summary">
        같은 물건(물건관리번호)의 공매 회차를 개찰일 순서로 이어 붙여, 처음 열린 회차부터 낙찰까지 몇 회차·며칠이 걸렸는지 셌습니다.
        첫 회차가 {START} 이후인 물건 {cs.length.toLocaleString()}개, 그중 낙찰 {sold.length.toLocaleString()}개.
        안 팔린 {unsold.length.toLocaleString()}개 가운데 {active.toLocaleString()}개는 마지막 회차가 최근 {ACTIVE_DAYS}일 안이라 아직 진행 중일 수 있습니다.
      </p>

      <section className="method">
        <h2>몇 번째 회차까지 팔렸나 (누적 낙찰 비율)</h2>
        <p>
          아직 안 팔린 물건도 &ldquo;그 회차까지는 안 팔렸다&rdquo;는 정보로 넣어 계산했습니다(카플란-마이어).
          실제로 열린 회차(낙찰·유찰)만 셉니다. 낙찰 뒤 미리 잡혀 있던 회차가 &lsquo;취소&rsquo;로 남는 경우가 많아 취소는 세지 않습니다.
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>구분</th><th className="num">물건 수</th>{ROUNDS.map((r) => <th key={r} className="num">{r}회차까지</th>)}</tr></thead>
            <tbody>
              <CurveRow label="전체" cs={cs} grid={ROUNDS} by="rounds" />
              {types.map(([t, v]) => <CurveRow key={t} label={t} cs={v} grid={ROUNDS} by="rounds" />)}
            </tbody>
          </table>
        </div>

        <h2>며칠 만에 팔렸나</h2>
        <p>기간은 처음 열린 회차의 개찰일부터 셉니다. 같은 날 여러 회차가 열리는 경우가 있어 &lsquo;첫 개찰일&rsquo; 비율이 1회차 비율보다 높을 수 있습니다.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>구분</th><th className="num">물건 수</th>{DAYS.map((d) => <th key={d} className="num">{d === 0 ? "첫 개찰일" : `${d}일까지`}</th>)}</tr></thead>
            <tbody>
              <CurveRow label="전체" cs={cs} grid={DAYS} by="days" />
              {types.map(([t, v]) => <CurveRow key={t} label={t} cs={v} grid={DAYS} by="days" />)}
            </tbody>
          </table>
        </div>
        <p className="summary">
          2회차 이상에서 팔린 물건의 첫 회차→낙찰 기간 중앙값: {median(sold.filter((c) => c.rounds > 1).map((c) => c.days))}일.
        </p>

        <h2>유찰되면 최저입찰가가 얼마나 내려가나</h2>
        <p>
          유찰 {cuts.length.toLocaleString()}번 뒤 다음 회차 최저입찰가 인하율: 중앙값 {pct(median(cuts)!)}, 가운데 80%는 {pct(q(cuts, 0.1))}~{pct(q(cuts, 0.9))}.
          {" "}{pct(cuts.filter((x) => x === 0).length / cuts.length)}는 같은 값으로 다시 나왔습니다.
          재산유형별 중앙값: {types.map(([t, v]) => `${t} ${pct(median(v.flatMap((c) => c.cuts)) ?? 0)}`).join(" · ")}.
        </p>

        <h2>시세보다 비싸게 내놓으면 늦게 팔린다</h2>
        <p>
          첫 회차 최저입찰가를 이 사이트의 추정 시세로 나눈 배율별 누적 낙찰 비율입니다. 추정 시세는 그해 1월 1일 전 낙찰로만 학습한 모델로 계산해,
          미래 데이터가 섞이지 않게 했습니다(2019년 이후 첫 회차, 추정 가능한 일반 차량 {priced.length.toLocaleString()}개).
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>첫 최저입찰가 ÷ 추정 시세</th><th className="num">물건 수</th>{[1, 2, 3, 6].map((r) => <th key={r} className="num">{r}회차까지</th>)}</tr></thead>
            <tbody>
              {bands.map(([label, lo, hi]) => (
                <CurveRow key={label} label={label} cs={priced.filter((p) => p.ratio >= lo && p.ratio < hi).map((p) => p.c)} grid={[1, 2, 3, 6]} by="rounds" />
              ))}
            </tbody>
          </table>
        </div>

        <h2>한계</h2>
        <ul>
          <li>안 팔린 물건 중에는 진행 중이 아니라 공매를 거둬들였거나 수의계약으로 넘어간 것도 있습니다. 이런 물건까지 &lsquo;아직 안 팔림&rsquo;으로 넣으므로 오래된 회차의 누적 낙찰 비율은 실제보다 높게 나올 수 있습니다.</li>
          <li>같은 물건이 다른 물건관리번호로 다시 공고되면 다른 물건으로 셉니다.</li>
          <li>낙찰 뒤 대금 미납 등으로 다시 공매된 물건은 첫 낙찰까지만 봅니다.</li>
        </ul>
      </section>
    </>
  );
}
