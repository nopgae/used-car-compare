import type { RowDataPacket } from "mysql2";
import metrics from "../../data/metrics.json";
import { db } from "../../lib/db";
import { median } from "../../lib/compare";
import { SALES_WHERE, type Sale } from "../../lib/estimate";
import { chains, cumulativeIncidence, cumulativeSold, END_EVENTS, endOf, priceAtFirstRound, type Chain, type End, type ItemInfo } from "../../lib/timing";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const START = "2018-04-01"; // 수집 시작(2018-01) 전에 첫 회차가 있었던 물건을 빼려고 3개월 띄운다
const ACTIVE_DAYS = 60;     // 마지막 회차가 수집 끝에서 이 안이면 '아직 진행 중'으로 본다
const ROUNDS = [1, 2, 3, 4, 5, 6, 8, 10];
const DAYS = [0, 7, 14, 30, 60, 90, 180];

type By = "rounds" | "days";
// 낙찰과 '안 팔리고 공매가 끝남'(수의계약 단계·더 열리지 않음)을 경쟁 사건으로, 진행 중인 물건만 중도 절단으로 센다
const incidence = (cs: Chain[], ends: Map<Chain, End>, grid: number[], by: By) =>
  cumulativeIncidence(cs.map((c) => { const e = ends.get(c)!; return { t: c[by], event: e === "open" ? null : e }; }), grid, END_EVENTS);

function CurveRow({ label, cs, ends, grid, by }: { label: string; cs: Chain[]; ends: Map<Chain, End>; grid: number[]; by: By }) {
  const cif = incidence(cs, ends, grid, by);
  const last = grid.length - 1;
  return (
    <tr>
      <td>{label}</td><td className="num">{cs.length.toLocaleString()}</td>
      {cif.sold.map((v, i) => <td key={i} className="num">{pct(v)}</td>)}
      <td className="num">{pct(cif.private[last] + cif.stopped[last])}</td>
    </tr>
  );
}

const fr = metrics.firstRoundSale;
const ratioCoef = fr.latestCoef[1].coef;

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
  const ends = new Map(cs.map((c) => [c, endOf(c, activeFrom)]));
  const count = (e: End) => cs.filter((c) => ends.get(c) === e).length;
  // 이전 방식(끝난 물건까지 '아직 안 팔림'으로 절단하는 카플란-마이어)과의 차이를 보여 주려고 전체만 같이 계산
  const kmAll = cumulativeSold(cs.map((c) => ({ t: c.rounds, sold: c.sold })), [1, 3, 10]);
  const ajAll = incidence(cs, ends, [1, 3, 10], "rounds").sold;
  const cuts = cs.flatMap((c) => c.cuts);
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))];

  // 재산유형별(100건 이상)
  const byType = new Map<string, Chain[]>();
  for (const c of cs) {
    const t = first.get(c.item)?.pt ?? "미상";
    byType.set(t, [...(byType.get(t) ?? []), c]);
  }
  const types = [...byType].filter(([, v]) => v.length >= 100).sort((a, b) => b[1].length - a[1].length);

  // 첫 최저입찰가 ÷ 추정 시세(그해 1월 1일 전 낙찰로만 학습한 모델, lib/timing.ts)
  const salesRows = sales.map((s) => ({ g: s.g as string, sale: { price: Number(s.p), year: s.y, km: s.km, soldAt: new Date(`${s.t}Z`) } as Sale }));
  const priced = priceAtFirstRound(cs.filter((c) => c.start >= "2019-01-01"), first as Map<string, ItemInfo>, salesRows);
  const bands: [string, number, number][] = [["0.6배 미만", 0, 0.6], ["0.6~0.9배", 0.6, 0.9], ["0.9~1.2배", 0.9, 1.2], ["1.2배 이상", 1.2, Infinity]];

  return (
    <>
      <h1>낙찰까지 걸리는 회차와 기간</h1>
      <p className="summary">
        같은 물건(물건관리번호)의 공매 회차를 개찰일 순서로 이어 붙여, 처음 열린 회차부터 낙찰까지 몇 회차·며칠이 걸렸는지 셌습니다.
        첫 회차가 {START} 이후인 물건 {cs.length.toLocaleString()}개, 그중 낙찰 {sold.length.toLocaleString()}개.
        안 팔린 {unsold.length.toLocaleString()}개 가운데 {count("open").toLocaleString()}개는 마지막 회차가 최근 {ACTIVE_DAYS}일 안이라 아직 진행 중이고,
        {count("private").toLocaleString()}개는 수의계약 단계에서, {count("stopped").toLocaleString()}개는 더 공고되지 않고 공매가 끝났습니다.
      </p>

      <section className="method">
        <h2>몇 번째 회차까지 팔렸나 (누적 낙찰 비율)</h2>
        <p>
          아직 진행 중인 물건은 &ldquo;그 회차까지는 안 팔렸다&rdquo;는 정보로만 넣고(중도 절단), 안 팔린 채 공매가 끝난 물건(수의계약 단계로 넘어감·더 공고되지 않음)은
          낙찰과 경쟁하는 별도 결말로 셌습니다(경쟁 위험 누적 발생률, Aalen-Johansen). 끝난 물건까지 &lsquo;아직 안 팔림&rsquo;으로 두면 그 뒤에 팔릴 것처럼 계산돼 낙찰 비율이 부풀기 때문입니다.
          실제로 열린 회차(낙찰·유찰)만 셉니다. 낙찰 뒤 미리 잡혀 있던 회차가 &lsquo;취소&rsquo;로 남는 경우가 많아 취소는 세지 않습니다.
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>구분</th><th className="num">물건 수</th>{ROUNDS.map((r) => <th key={r} className="num">{r}회차까지</th>)}<th className="num">안 팔리고 끝남</th></tr></thead>
            <tbody>
              <CurveRow label="전체" cs={cs} ends={ends} grid={ROUNDS} by="rounds" />
              {types.map(([t, v]) => <CurveRow key={t} label={t} cs={v} ends={ends} grid={ROUNDS} by="rounds" />)}
            </tbody>
          </table>
        </div>
        <p className="summary">
          &lsquo;안 팔리고 끝남&rsquo;은 {ROUNDS.at(-1)}회차까지 안 팔린 채 공매가 끝났을 비율입니다.
          끝난 물건을 &lsquo;아직 안 팔림&rsquo;으로 두던 이전 방식(카플란-마이어)으로는 전체 1·3·10회차까지 {kmAll.map(pct).join(" · ")}, 지금 방식으로는 {ajAll.map(pct).join(" · ")}입니다.
        </p>

        <h2>며칠 만에 팔렸나</h2>
        <p>기간은 처음 열린 회차의 개찰일부터 셉니다. 같은 날 여러 회차가 열리는 경우가 있어 &lsquo;첫 개찰일&rsquo; 비율이 1회차 비율보다 높을 수 있습니다.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>구분</th><th className="num">물건 수</th>{DAYS.map((d) => <th key={d} className="num">{d === 0 ? "첫 개찰일" : `${d}일까지`}</th>)}<th className="num">안 팔리고 끝남</th></tr></thead>
            <tbody>
              <CurveRow label="전체" cs={cs} ends={ends} grid={DAYS} by="days" />
              {types.map(([t, v]) => <CurveRow key={t} label={t} cs={v} ends={ends} grid={DAYS} by="days" />)}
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
            <thead><tr><th>첫 최저입찰가 ÷ 추정 시세</th><th className="num">물건 수</th>{[1, 2, 3, 6].map((r) => <th key={r} className="num">{r}회차까지</th>)}<th className="num">안 팔리고 끝남</th></tr></thead>
            <tbody>
              {bands.map(([label, lo, hi]) => (
                <CurveRow key={label} label={label} cs={priced.filter((p) => p.ratio >= lo && p.ratio < hi).map((p) => p.c)} ends={ends} grid={[1, 2, 3, 6]} by="rounds" />
              ))}
            </tbody>
          </table>
        </div>

        <h2>첫 회차에 팔릴지 미리 맞혀 보기</h2>
        <p>
          공고 시점에 아는 정보(첫 최저입찰가÷추정 시세, 차령, 주행거리, 재산유형)로 &ldquo;첫 회차에 낙찰될 확률&rdquo;을 로지스틱 회귀로 계산했습니다.
          가격 추정과 같은 방식으로 최근 2년을 6개월씩 4번 나누고, 매번 그 전에 첫 회차가 열린 물건으로만 학습했습니다(대상 {fr.usableItems.toLocaleString()}개).
          비교 기준은 학습 기간 전체 낙찰률을 모두에게 주는 것과, 위 표의 배율 구간별 낙찰률을 주는 규칙입니다.
        </p>
        <ul>
          <li><strong>AUC</strong>: 첫 회차에 팔린 물건과 안 팔린 물건을 하나씩 골랐을 때 팔린 쪽에 더 높은 확률을 준 비율. 0.5면 구별 못 함, 1이면 완벽.</li>
          <li><strong>브라이어 점수</strong>: (예측 확률 − 실제 0 또는 1)²의 평균. 낮을수록 확률이 정확.</li>
        </ul>
        <div className="table-wrap">
          <table>
            <thead><tr><th>맞힌 기간</th><th className="num">물건 수</th><th className="num">실제 1회차 낙찰</th><th className="num">전체 낙찰률</th><th className="num">배율 구간표</th><th className="num">로지스틱 회귀</th></tr></thead>
            <tbody>
              {[...fr.backtest, { testFrom: "4개 기간 합산", testTo: "", soldAtFirstRate: null, ...fr.pooled }].map((b) => (
                <tr key={b.testFrom}>
                  <td>{b.testTo ? `${b.testFrom}~${b.testTo}` : b.testFrom}</td><td className="num">{b.n.toLocaleString()}</td>
                  <td className="num">{b.soldAtFirstRate === null ? "-" : pct(b.soldAtFirstRate)}</td>
                  {[b.overall, b.band, b.model].map((x, i) => <td key={i} className="num">AUC {x.auc.toFixed(2)} · {x.brier.toFixed(3)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>예측 확률이 맞는가 (4개 기간 합산)</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>예측 확률 구간</th><th className="num">물건 수</th><th className="num">평균 예측</th><th className="num">실제 1회차 낙찰</th></tr></thead>
            <tbody>
              {fr.calibration.model.filter((c) => c.n).map((c) => (
                <tr key={c.from}><td>{pct(c.from)}~{pct(c.to)}</td><td className="num">{c.n.toLocaleString()}</td><td className="num">{pct(c.predicted!)}</td><td className="num">{pct(c.actual!)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="summary">
          가장 최근 학습에서 첫 최저입찰가÷추정 시세가 2배가 되면 첫 회차 낙찰 오즈는 {(2 ** ratioCoef).toFixed(2)}배가 됩니다.
          합산 행에서 &lsquo;전체 낙찰률&rsquo;의 AUC가 0.5가 아닌 것은 기간마다 다른 낙찰률을 줬기 때문입니다.
          이번 계산에서 로지스틱 회귀는 순서는 조금 더 잘 가리지만(AUC) 확률의 정확도(브라이어)는 배율 구간표와 거의 같습니다. 배율 하나가 정보 대부분을 담고 있다는 뜻입니다.
          예측이 실제보다 높은 구간이 있는 것은, 위 표의 &lsquo;실제 1회차 낙찰&rsquo; 열처럼 낙찰률이 기간마다 내려가는데 과거 데이터로 학습했기 때문으로 보입니다.
        </p>

        <h2>한계</h2>
        <ul>
          <li>&lsquo;진행 중&rsquo;과 &lsquo;끝남&rsquo;은 마지막 회차가 수집 끝 {ACTIVE_DAYS}일 안인지로만 나눕니다. 그 사이 공매가 끝난 물건은 진행 중으로, 몇 달 쉬었다 다시 열릴 물건은 끝남으로 잘못 들어갈 수 있습니다.</li>
          <li>&lsquo;더 공고되지 않음&rsquo;에는 거둬들임·취소 외에 다른 물건관리번호로 다시 공고된 경우가 섞여 있습니다(데이터로 구분 못 함). 수의계약 단계로 넘어간 물건이 실제로 팔렸는지는 데이터에 없습니다.</li>
          <li>같은 물건이 다른 물건관리번호로 다시 공고되면 다른 물건으로 셉니다.</li>
          <li>낙찰 뒤 대금 미납 등으로 다시 공매된 물건은 첫 낙찰까지만 봅니다.</li>
        </ul>
      </section>
    </>
  );
}
