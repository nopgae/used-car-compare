"use client";
import { useEffect, useRef, useState } from "react";
import type { Listing } from "../../lib/data";
import { stateLines, warnings, type CarDetail } from "../../lib/detail";
import { LOT_OR_SCRAP } from "../../lib/estimate";
import { km, won } from "../../lib/format";
import { byCar, closedItems, collectedAt, isPersonalCar, kstNow, laterNote, openRounds, photoUrl, roundState, thumbSn, voidReason } from "../../lib/live";
import { biasNote } from "../../lib/mlops";
import { scorecard } from "../../lib/score";
import { useLive } from "../../lib/useData";

const pctText = (v: number) => `${Math.round(v * 100)}%`;

function note(l: Listing) {
  const v = voidReason(l);
  if (v) return v;
  if (l.special) return "특수 개조·용도 차량이라 예측 안 함";
  if (LOT_OR_SCRAP.test(l.name)) return "여러 대 묶음·폐차 조건이라 예측 안 함";
  if (l.predicted === null) return l.group ? "연식·주행거리 없음 또는 학습 데이터 부족" : "모델 계열을 알 수 없음";
  if (l.minBid !== null && l.predicted < l.minBid) return "예상가가 최저입찰가보다 낮음: 유찰 가능성";
  return "";
}

// 공고 글은 원문 그대로만 보인다. 못 받은 것과 공고에 없는 것을 구분하고, 주의 줄이 없다고 '문제 없음'이라 하지 않는다.
function Notice({ d }: { d: CarDetail | undefined }) {
  if (!d) return <p className="meta">공고 글을 아직 받지 못함</p>;
  const warn = warnings(d), state = stateLines(d);
  const parts = ([["유의사항", d.cautions], ["기타사항", d.etc], ["부대조건", d.terms === d.cautions ? null : d.terms]] as const).filter(([, t]) => t);
  return (
    <div className="notice">
      {warn.length > 0 && <div className="warn"><strong>⚠ 주의 조건</strong>{warn.map((w) => <p key={w}>{w}</p>)}</div>}
      {state.map((l) => <p className="state" key={l}>{l}</p>)}
      {parts.length === 0 ? <p className="meta">공고에 상태 정보 없음</p> : (
        <details>
          <summary>공고 글 전체</summary>
          {parts.map(([k, t]) => <div key={k}><strong>{k}</strong><p className="full">{t}</p></div>)}
        </details>
      )}
      {d.appraisals.map((a, i) => (
        <a className="meta" key={a.url} href={a.url} target="_blank" rel="noopener noreferrer">감정평가서{d.appraisals.length > 1 && ` ${i + 1}`}{a.date && ` (${a.date})`} 온비드에서 받기 ↗</a>
      ))}
    </div>
  );
}

export function LiveView() {
  const { data, error } = useLive();
  const [personal, setPersonal] = useState(true);
  const [photos, setPhotos] = useState<{ title: string; thumb: string } | null>(null);
  const [now, setNow] = useState(() => kstNow());
  useEffect(() => { const t = setInterval(() => setNow(kstNow()), 60_000); return () => clearInterval(t); }, []); // 열어 둔 사이 마감된 차도 빠지게
  const dialog = useRef<HTMLDialogElement>(null);
  if (error) return <p>데이터를 불러오지 못했습니다: {error}</p>;
  if (!data) return <p className="summary">불러오는 중…</p>;
  const s = scorecard(data.scored);
  const bias = biasNote(data.scored);
  const open = openRounds(data.listings, now), closedIds = closedItems(data.listings, now);
  const closed = byCar(data.listings).length - byCar(open).length;
  const cars = byCar(open);
  const at = collectedAt(data);
  const days = Math.floor((Date.parse(now) - Date.parse(at)) / 86400_000);
  const count = (s: string) => cars.filter((c) => roundState(c, closedIds, now) === s).length;
  const [before, unknown] = [count("before"), count("unknown")];
  const shown = personal ? cars.filter(isPersonalCar) : cars;

  return (
    <>
      <p className="summary">
        <strong>{at}에 받은 목록</strong>입니다. 지금 입찰 중 {(cars.length - before - unknown).toLocaleString()}대{before > 0 && `, 입찰 시작 전 ${before}대`}{unknown > 0 && `, 앞 회차가 끝나 낙찰됐을 수 있는 차 ${unknown}대`}{closed > 0 && `. 이미 마감된 ${closed}대는 뺐습니다`}. 사진은 온비드 공고 사진을 줄인 것이고, 누르면 원본을 볼 수 있습니다. 차 상태와 주의 조건은 처음 본 날의 공고 글을 그대로 옮긴 것입니다(사람 이름·연락처만 가림). 첨부 공고문에만 있는 조건은 여기 나오지 않으니 입찰 전에 온비드에서 공고문을 확인하세요.
      </p>
      {days >= 1 && <p className="note stale" role="status"><strong>{days}일 넘게 새로 받지 못한 목록입니다.</strong> 그 뒤에 낙찰되거나 취소된 차, 새로 나온 차는 반영되지 않았습니다. 입찰 전에 온비드에서 확인하세요.</p>}
      <details className="summary">
        <summary>예상 낙찰가는 어떻게 정하나</summary>
        <p>
          예상 낙찰가는 물건을 처음 본 날 마감 시점 시세로 계산해 저장하고, 이후 바꾸지 않습니다. 2026-12-17부터는 예측이 그 회차 최저입찰가보다 낮으면 최저입찰가로 올립니다(낙찰가는 그 회차 최저입찰가 아래일 수 없음). 회차마다 따로 예측하고 같은 회차의 낙찰가로 채점합니다.
          압류재산·파산자산은 최저입찰가를 매주 낮춘 회차들을 한꺼번에 공고하므로(지금 공고된 회차 {open.length.toLocaleString()}건) 차마다 가장 먼저 마감하는 회차만 보여 주고, 뒤 회차에서 최저입찰가가 얼마까지 내려가는지 적었습니다.
        </p>
      </details>
      {bias && <p className="note">{bias.full}</p>}
      <div className="filters">
        <label>차종
          <select value={personal ? "personal" : "all"} onChange={(e) => setPersonal(e.target.value === "personal")}>
            <option value="personal">승용차·SUV</option>
            <option value="all">전체</option>
          </select>
        </label>
      </div>
      <p className="summary">{shown.length.toLocaleString()}대 · 마감 빠른 순{personal && " · 구급·순찰 같은 특수 개조 차는 뺐습니다"}</p>
      <div className="cards">
        {shown.map((l) => {
          const title = l.group ? `${l.group}${l.year ? ` · ${l.year}년식` : ""}` : l.name;
          const state = roundState(l, closedIds, now);
          const notes = [note(l), laterNote(l)].filter(Boolean);
          return (
            <article className="card" key={l.id}>
              {l.img ? (
                <button className="photo" aria-label={`${title} 원본 사진 크게 보기`} onClick={() => { setPhotos({ title, thumb: l.img! }); dialog.current?.showModal(); }}>
                  <img src={l.photo ? `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/${l.photo}` : l.img} alt={`${title} 사진`} loading="lazy" />
                  <span>크게 보기</span>
                </button>
              ) : <div className="noimg">사진 없음</div>}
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
                {l.url && <a className="open-notice" href={l.url} target="_blank" rel="noopener noreferrer" aria-label={`${title} 온비드 공고 보기(새 창)`}>온비드 공고 보기 ↗</a>}
                <Notice d={data.details?.[l.id.split("~")[0]]} />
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

      <dialog ref={dialog} className="lightbox" onClose={() => setPhotos(null)} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
        {photos && (
          <>
            <div className="lightbox-bar">
              <strong>{photos.title}</strong>
              <span>온비드 원본 사진(장당 수 MB라 조금 걸립니다)</span>
              <button className="secondary" onClick={() => dialog.current?.close()}>닫기</button>
            </div>
            {/* 사진 장수를 API가 알려 주지 않아 썸네일 첨부부터 1~6번을 불러 보고 없거나 사진이 아닌 것(서류 PDF 등)은 숨긴다 */}
            {[...new Set([thumbSn(photos.thumb), 1, 2, 3, 4, 5, 6])].map((n) => (
              <img key={n} src={photoUrl(photos.thumb, n)} alt={`${photos.title} 사진 ${n}`} loading="lazy"
                onError={(e) => { e.currentTarget.style.display = "none"; }} />
            ))}
          </>
        )}
      </dialog>

      <section className="method">
        <h2>예측 성적표 (마감 전 예측 vs 실제 낙찰가)</h2>
        {s === null ? (
          <p>아직 채점된 예측이 없습니다. 예측을 남긴 공매가 마감·개찰되면 매일 여기에 쌓입니다.</p>
        ) : (
          <>
            <p>
              채점 {s.n.toLocaleString()}건({s.from}~{s.to} 개찰) · 치우침 {s.bias > 0 ? "+" : ""}{pctText(s.bias)} · 오차 중앙값 <strong>{pctText(s.medianApe)}</strong> · ±20% 안 {pctText(s.within20)} · 80% 범위 적중 {pctText(s.inBand)}
            </p>
            {!!data.scrapSold && <p>마감 전에 폐차 조건을 알아 예상가를 내지 않은 {data.scrapSold.toLocaleString()}건은 여기에 넣지 않았습니다.</p>}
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
