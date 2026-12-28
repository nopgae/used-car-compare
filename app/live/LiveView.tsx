"use client";
import Link from "next/link";
import { useState } from "react";
import { km, won } from "../../lib/format";
import { byCar, closedItems, collectedAt, isPersonalCar, laterNote, openRounds, roundState, voidReason } from "../../lib/live";
import { biasNote } from "../../lib/mlops";
import { scorecard, SHADOW_TARGET, shadowScore } from "../../lib/score";
import { useLive } from "../../lib/useData";
import { CarPhoto, useLightbox } from "../Lightbox";
import { carTitle, Notice, predictionNote, StaleNote, useNow } from "./parts";

const pctText = (v: number) => `${Math.round(v * 100)}%`;

export function LiveView() {
  const { data, error } = useLive();
  const [personal, setPersonal] = useState(true);
  const now = useNow();
  const [openPhoto, dialog] = useLightbox();
  if (error) return <p>데이터를 불러오지 못했습니다: {error}</p>;
  if (!data) return <p className="summary">불러오는 중…</p>;
  const s = scorecard(data.scored), duel = shadowScore(data.scored);
  const bias = biasNote(data.scored);
  const open = openRounds(data.listings, now), closedIds = closedItems(data.listings, now);
  const closed = byCar(data.listings).length - byCar(open).length;
  const cars = byCar(open);
  const at = collectedAt(data);
  const count = (s: string) => cars.filter((c) => roundState(c, closedIds, now) === s).length;
  const [before, unknown] = [count("before"), count("unknown")];
  const shown = personal ? cars.filter(isPersonalCar) : cars;

  return (
    <>
      <p className="summary">
        <strong>{at}에 받은 목록</strong> · 입찰 중 {(cars.length - before - unknown).toLocaleString()}대{before > 0 && ` · 시작 전 ${before}대`}{unknown > 0 && ` · 앞 회차가 끝나 낙찰됐을 수 있는 차 ${unknown}대`}. 입찰 전에 온비드 공고문을 확인하세요.
      </p>
      <StaleNote at={at} now={now} />
      <details className="summary">
        <summary>예상 낙찰가와 이 목록에 대해</summary>
        {bias && <p>{bias.full}</p>}
        <p>
          예상 낙찰가는 물건을 처음 본 날 마감 시점 시세로 계산해 저장하고, 이후 바꾸지 않습니다. 2026-12-17부터는 예측이 그 회차 최저입찰가보다 낮으면 최저입찰가로 올립니다(낙찰가는 그 회차 최저입찰가 아래일 수 없음). 회차마다 따로 예측하고 같은 회차의 낙찰가로 채점합니다.
        </p>
        <p>
          압류재산·파산자산은 최저입찰가를 매주 낮춘 회차들을 한꺼번에 공고하므로(지금 공고된 회차 {open.length.toLocaleString()}건) 차마다 가장 먼저 마감하는 회차만 보여 줍니다. 다른 회차는 &lsquo;자세히 보기&rsquo;에 있습니다.{closed > 0 && ` 이미 마감된 ${closed}대는 뺐습니다.`}
        </p>
        <p>
          사진은 온비드 공고 사진을 줄인 것이고, 누르면 원본을 볼 수 있습니다. 차 상태와 주의 조건은 처음 본 날의 공고 글을 그대로 옮긴 것입니다(사람 이름·연락처만 가림). 첨부 공고문에만 있는 조건은 여기 나오지 않습니다. &lsquo;승용차·SUV&rsquo;에서는 구급·순찰 같은 특수 개조 차를 뺍니다.
        </p>
      </details>
      <div className="filters">
        <label>차종 · {shown.length.toLocaleString()}대, 마감 빠른 순
          <select value={personal ? "personal" : "all"} onChange={(e) => setPersonal(e.target.value === "personal")}>
            <option value="personal">승용차·SUV</option>
            <option value="all">전체</option>
          </select>
        </label>
      </div>
      <div className="cards">
        {shown.map((l) => {
          const title = carTitle(l), item = l.id.split("~")[0];
          const state = roundState(l, closedIds, now);
          const notes = [predictionNote(l), laterNote(l)].filter(Boolean);
          return (
            <article className="card" key={l.id}>
              <CarPhoto title={title} img={l.img} photo={l.photo} onOpen={openPhoto} />
              <div className="card-body">
                <h3>{title}</h3>
                <p className="sub">{l.name}</p>
                <p className="meta">{[l.year && `${l.year}년식`, l.km !== null && km(l.km), l.region, l.property].filter(Boolean).join(" · ")}</p>
                <dl className="prices">
                  <div><dt>최저입찰가</dt><dd>{won(l.minBid)}</dd></div>
                  <div><dt>예상 낙찰가</dt><dd className="pred">{voidReason(l) && l.predicted !== null ? <s>{won(l.predicted)}</s> : won(l.predicted)}</dd></div>
                </dl>
                {l.low !== null && l.high !== null && <p className="meta">{voidReason(l) ? <s>80% 범위 {won(l.low)}~{won(l.high)}</s> : <>80% 범위 {won(l.low)}~{won(l.high)}</>}</p>}
                {bias && l.predicted !== null && !voidReason(l) && <p className="meta">{bias.short}</p>}
                <p className="meta">입찰 마감 <strong>{l.bidEnd ?? "-"}</strong></p>
                {state === "before" && <p className="meta">입찰 시작 전: <strong>{l.bidStart}</strong>부터</p>}
                {state === "unknown" && <p className="note"><strong>앞 회차가 이미 끝났습니다.</strong> 거기서 낙찰됐으면 이 회차는 열리지 않습니다.</p>}
                <div className="links">
                  <Link className="open-notice" href={`/car?id=${encodeURIComponent(item)}`} aria-label={`${title} 자세히 보기`}>자세히 보기</Link>
                  {l.url && <a className="open-notice" href={l.url} target="_blank" rel="noopener noreferrer" aria-label={`${title} 온비드 공고 보기(새 창)`}>온비드 공고 보기 ↗</a>}
                </div>
                <Notice d={data.details?.[item]} />
                {/* 상용 매물 사이트 가격은 가져오지 않는다(약관): 검색 링크만 건다 */}
                {l.group && (
                  <a className="meta" href={`https://search.naver.com/search.naver?query=${encodeURIComponent(`${l.group} ${l.year ? `${l.year}년식 ` : ""}중고차 시세`)}`} target="_blank" rel="noopener noreferrer">
                    시중 시세 검색 ↗
                  </a>
                )}
                {notes.length > 0 && <p className="note">{notes.join(" · ")}</p>}
              </div>
            </article>
          );
        })}
      </div>

      {dialog}

      <section className="method">
        <h2>예측 성적표 (마감 전 예측 vs 실제 낙찰가)</h2>
        {s === null ? (
          <p>아직 채점된 예측이 없습니다. 예측을 남긴 공매가 마감·개찰되면 매일 여기에 쌓입니다.</p>
        ) : (
          <>
            <p>
              채점 {s.n.toLocaleString()}건({s.from}~{s.to} 개찰) · 치우침 {s.bias > 0 ? "+" : ""}{pctText(s.bias)} · 오차 중앙값 <strong>{pctText(s.medianApe)}</strong> · ±20% 안 {pctText(s.within20)} · 80% 범위 적중 {pctText(s.inBand)}
              {" · "}<Link href="/results">사진과 함께 보기</Link>
            </p>
            {!!data.scrapSold && <p>마감 전에 폐차 조건을 알아 예상가를 내지 않은 {data.scrapSold.toLocaleString()}건은 여기에 넣지 않았습니다.</p>}
            <p className="note">
              도전자 모델과 비교: {duel === null
                ? "아직 둘 다 예측한 낙찰이 없습니다."
                : <>같은 {duel.n.toLocaleString()}건에서 오차 중앙값 지금 모델 <strong>{pctText(duel.now)}</strong>, 도전자 <strong>{pctText(duel.shadow)}</strong>.</>}
              {" "}{SHADOW_TARGET}건이 쌓이기 전에는 모델을 바꾸지 않습니다. <a href="https://github.com/nopgae/used-car-compare/blob/main/docs/CHALLENGER.md">도전자는 어떤 모델인가</a>
            </p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>개찰일</th><th>물건명</th><th className="num">예측</th><th className="num">실제 낙찰가</th><th className="num">오차</th></tr></thead>
                <tbody>
                  {data.scored.slice(0, 30).map((r) => (
                    <tr key={r.id}>
                      <td>{r.opened.slice(0, 10)}</td><td className="name">{r.name}</td><td className="num">{won(r.predicted)}</td>
                      <td className="num">{won(r.actual)}</td><td className="num">{r.predicted > r.actual ? "+" : ""}{pctText((r.predicted - r.actual) / r.actual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="method">
        <h2>수집 이력 (최근 30회)</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>시각</th><th>작업</th><th className="num">API 호출</th><th className="num">저장</th><th>오류</th></tr></thead>
            <tbody>
              {data.runs.map((r, i) => (
                <tr key={i}><td>{r.at}</td><td>{r.job}</td><td className="num">{r.calls}</td><td className="num">{r.rows.toLocaleString()}</td><td className="name">{r.error ?? ""}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
