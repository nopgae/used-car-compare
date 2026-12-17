import { Suspense } from "react";
import metrics from "../../data/metrics.json";
import { won } from "../../lib/format";
import { EstimateView } from "./EstimateView";

const pctText = (v: number) => `${Math.round(v * 100)}%`;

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

        <h2>최저입찰가를 알면 (진행 중 공매 예측에 사용)</h2>
        <p>
          공매 공고에는 최저입찰가가 미리 나오고, 낙찰가는 그보다 낮을 수 없습니다(실제 데이터에서도 0건).
          예측이 최저입찰가보다 낮으면 최저입찰가로 올리는 규칙만 더해, 최근 6개월 중 최저입찰가가 공고된 {m.minBidSubset.model.n.toLocaleString()}건으로 비교했습니다.
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>방법</th><th className="num">오차 중앙값</th><th className="num">±20% 안</th><th className="num">평균 절대오차</th><th className="num">80% 범위 적중</th></tr></thead>
            <tbody>
              {([["이 추정", m.minBidSubset.model], ["이 추정 + 최저입찰가 하한 (채택)", m.minBidSubset.floorModel], ["최저입찰가를 변수로 넣은 식 + 하한", m.minBidSubset.minBidModel]] as const).map(([label, s]) => (
                <tr key={label}><td>{label}</td><td className="num">{pctText(s.medianApe)}</td><td className="num">{pctText(s.within20pct)}</td><td className="num">{won(s.maeWon)}</td><td className="num">{pctText(s.interval80Coverage)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="summary">
          최저입찰가를 변수로 넣은 식은 앞의 세 기간에서는 더 잘 맞았지만, 최근 6개월에 낙찰가/최저입찰가 비율이 낮아지자 오차 중앙값과 80% 범위 적중이 나빠져 하한 규칙만 씁니다.
          가격대별 오차 중앙값(4개 기간 합산, 하한 적용): {m.byPrice.map((b) => `${b.label} ${pctText(b.floor)}`).join(" · ")}.
        </p>
      </section>
    </>
  );
}
