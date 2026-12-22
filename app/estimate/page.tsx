import { Suspense } from "react";
import clusterFile from "../../data/clusters.json";
import metrics from "../../data/metrics.json";
import { km, won } from "../../lib/format";
import { EstimateView } from "./EstimateView";

const pctText = (v: number) => `${Math.round(v * 100)}%`;

export const metadata = { title: "공매 낙찰가 추정" };

export default function EstimatePage() {
  const m = metrics;
  return (
    <>
      <h1>공매 낙찰가 추정</h1>
      <Suspense>
        <EstimateView />
      </Suspense>

      <section className="method">
        <h2>얼마나 맞나 (홀드아웃 검증)</h2>
        <p>
          {m.split.testFrom}~{m.split.testTo} 낙찰 {m.counts.compared.toLocaleString()}건을 떼어 두고, 그 이전 데이터로만 학습해 맞혀 봤습니다.
          진행 중 공매에 대해 마감 전에 남긴 예측의 실제 성적은 <a href="../live/">진행 중 공매</a>에서 날마다 쌓입니다.
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>방법</th><th className="num">오차 중앙값</th><th className="num">±20% 안</th><th className="num">평균 절대오차</th></tr></thead>
            <tbody>
              <tr><td>이 추정({m.method})</td><td className="num">{pctText(m.model.medianApe)}</td><td className="num">{pctText(m.model.within20pct)}</td><td className="num">{won(m.model.maeWon)}</td></tr>
              <tr><td>비교 기준({m.baselineMethod})</td><td className="num">{pctText(m.baseline.medianApe)}</td><td className="num">{pctText(m.baseline.within20pct)}</td><td className="num">{won(m.baseline.maeWon)}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="summary">
          80% 범위 안에 실제 낙찰가가 든 비율: {pctText(m.model.interval80Coverage)}. 구급·소방·순찰차 같은 특수 개조 차량, 여러 대 묶음, 폐차 조건 매각은 학습과 추정에서 뺐습니다.
          차 상태·옵션·사고 이력은 데이터에 없어 반영하지 못합니다.
        </p>

        <h2>기간을 바꿔도 같은가 (6개월씩 4번)</h2>
        <p>한 번 나눈 결과가 우연이 아닌지 보려고, 최근 2년을 6개월씩 나눠 매번 그 이전 데이터로만 학습해 다시 맞혀 봤습니다.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>맞힌 기간</th><th className="num">건수</th><th className="num">이 추정 오차 중앙값</th><th className="num">비교 기준</th><th className="num">80% 범위 적중</th></tr></thead>
            <tbody>
              {m.backtest.map((b) => (
                <tr key={b.testFrom}>
                  <td>{b.testFrom}~{b.testTo}</td><td className="num">{b.compared.toLocaleString()}</td>
                  <td className="num">{pctText(b.model.medianApe)}</td><td className="num">{pctText(b.baseline.medianApe)}</td><td className="num">{pctText(b.model.interval80Coverage)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2>최저입찰가를 알면</h2>
        <p>
          공매 공고에는 회차마다 최저입찰가가 미리 나오고, 낙찰가는 그 회차 최저입찰가보다 낮을 수 없습니다
          (낙찰 {m.belowMinBid.sameRound.n.toLocaleString()}건 중 {m.belowMinBid.sameRound.below.toLocaleString()}건).
          그래서 예측이 최저입찰가보다 낮으면 최저입찰가로 올리는 규칙을 더해 봤습니다. 어느 회차의 최저입찰가를 아느냐에 따라 두 가지로 나눴습니다.
        </p>
        <ul>
          <li><strong>그 회차 최저입찰가</strong> (채택, 진행 중 공매 예측): 진행 중 공매는 회차마다 따로 예측하고 채점하므로 그 회차 최저입찰가를 미리 압니다.</li>
          <li><strong>첫 회차 최저입찰가</strong>: 처음 공고됐을 때 최종 낙찰가를 맞히는 경우입니다. 유찰되면 다음 회차 최저입찰가가 내려가므로
            실제 낙찰가가 첫 회차 최저입찰가보다 낮은 경우가 있습니다({m.belowMinBid.firstRound.n.toLocaleString()}건 중 {m.belowMinBid.firstRound.below.toLocaleString()}건).</li>
        </ul>
        <p>두 최저입찰가가 모두 있는 건만 골라 같은 건으로 비교한 오차 중앙값(괄호는 80% 범위 적중)입니다.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>맞힌 기간</th><th className="num">건수</th><th className="num">이 추정</th><th className="num">+ 그 회차 하한</th><th className="num">+ 첫 회차 하한</th><th className="num">최저입찰가를 변수로 넣은 식</th></tr></thead>
            <tbody>
              {m.backtest.map(({ testFrom, testTo, minBidSubset: s }) => (
                <tr key={testFrom}>
                  <td>{testFrom}~{testTo}</td><td className="num">{s.model.n.toLocaleString()}</td>
                  {[s.model, s.floorModel, s.floorFirstModel, s.minBidModel].map((x, i) => (
                    <td key={i} className="num">{pctText(x.medianApe)} ({pctText(x.interval80Coverage)})</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="summary">
          최저입찰가를 변수로 넣은 식은 기간에 따라 오르내림이 커서 쓰지 않고, 하한 규칙만 씁니다.
          가격대별 오차 중앙값(4개 기간 합산, 그 회차 하한 / 첫 회차 하한): {m.byPrice.map((b) => `${b.label} ${pctText(b.floor)} / ${pctText(b.floorFirst)}`).join(" · ")}.
        </p>
        <p className="summary">
          재산 유형별(4개 기간 합산, 하한 없는 기본 모델, 오차 중앙값 · 치우침 · 80% 범위 적중): {m.byProperty.map((b) => `${b.label} ${b.n.toLocaleString()}건 ${pctText(b.medianApe)} · ${b.bias > 0 ? "+" : ""}${pctText(b.bias)} · ${pctText(b.interval80Coverage)}`).join(" / ")}.
          치우침은 (예측−실제)÷실제의 중앙값으로, +면 비싸게, −면 싸게 예측한 것입니다. 낙찰된 건만 채점하므로 끝내 안 팔린 차는 들어 있지 않습니다.
        </p>
      </section>

      <section className="method">
        <h2>비슷한 차 묶기 (k-평균 군집)</h2>
        <p>
          공고 시점에 아는 특징(차령, 주행거리, 추정 시세, 차종)으로 차 {clusterFile.n.toLocaleString()}대를 묶었습니다.
          단위가 다른 숫자는 평균 0·표준편차 1로 맞추고, 차종은 0/1로 넣었습니다. 묶음 수(k)는 실루엣 점수가 가장 높은 값을 골랐습니다.
          실루엣 점수는 &ldquo;자기 묶음 안에서는 가깝고 다른 묶음과는 먼가&rdquo;를 −1~1로 나타냅니다(1에 가까울수록 또렷하게 갈림).
        </p>
        <p className="summary">k별 실루엣 점수: {clusterFile.silhouetteByK.map((s) => `k=${s.k} ${s.silhouette.toFixed(2)}`).join(" · ")} → k={clusterFile.k}</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>묶음</th><th className="num">대수</th><th className="num">차령</th><th className="num">주행거리</th><th className="num">추정 시세</th><th>차종</th><th>많은 모델 계열</th><th className="num">첫 회차 낙찰</th><th className="num">낙찰가÷추정 시세</th><th className="num">낙찰가÷첫 최저입찰가</th></tr></thead>
            <tbody>
              {clusterFile.clusters.map((c) => (
                <tr key={c.id}>
                  <td>{c.id + 1}</td><td className="num">{c.n.toLocaleString()}</td><td className="num">{c.age!.toFixed(1)}년</td><td className="num">{km(c.km)}</td>
                  <td className="num">{won(c.estimate)}</td><td>{c.categories.map((x) => `${x.name} ${pctText(x.share!)}`).join(", ")}</td>
                  <td>{c.groups.map((x) => x.name).join(", ")}</td><td className="num">{pctText(c.soldAtFirstRate!)}</td>
                  <td className="num">{c.priceToEstimate}배</td><td className="num">{c.priceToFirstMinBid}배</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="summary">
          차령·주행거리·추정 시세는 중앙값입니다. 실루엣 점수가 낮아(0에 가까움) 차들이 또렷한 덩어리로 나뉘지는 않습니다.
          묶음마다 여러 차종이 섞여 있고 첫 회차 낙찰 비율도 비슷하므로, 묶음은 대략적인 요약으로만 쓰고 실제 비교는 같은 모델 계열의 가까운 사례로 합니다.
        </p>
      </section>
    </>
  );
}
