"use client";
import Link from "next/link";
import { useState } from "react";
import type { Scored } from "../../lib/data";
import { km, won } from "../../lib/format";
import { isPersonalCar } from "../../lib/live";
import { errorOf, inBand, RESULT_SORTS, type ResultSort, scorecard } from "../../lib/score";
import { useLive } from "../../lib/useData";
import { CarPhoto, useLightbox } from "../Lightbox";

const pctText = (v: number) => `${Math.round(v * 100)}%`;

function verdict(r: Scored) {
  const e = Math.round(errorOf(r) * 100);
  return e === 0 ? "거의 같음" : `실제보다 ${Math.abs(e)}% ${e > 0 ? "높게" : "낮게"} 예상`;
}

// 80% 범위(띠) 위에 예상가와 실제 낙찰가를 찍는다. 값은 위아래 글에 다 있어 화면 낭독에서는 뺀다
function RangeBar({ r }: { r: Scored }) {
  const min = Math.min(r.low, r.actual), span = Math.max(r.high, r.actual) - min || 1;
  const at = (v: number) => `${((v - min) / span) * 100}%`;
  return (
    <div className="range" aria-hidden="true">
      <i className="band" style={{ left: at(r.low), width: `${((r.high - r.low) / span) * 100}%` }} />
      <i className="dot guess" style={{ left: at(r.predicted) }} />
      <i className="dot real" style={{ left: at(r.actual) }} />
    </div>
  );
}

export function ResultsView() {
  const { data, error } = useLive();
  const [q, setQ] = useState("");
  const [personal, setPersonal] = useState(false);
  const [withPhoto, setWithPhoto] = useState(false);
  const [sort, setSort] = useState<ResultSort>("recent");
  const [openPhoto, dialog] = useLightbox();
  if (error) return <p>데이터를 불러오지 못했습니다: {error}</p>;
  if (!data) return <p className="summary">불러오는 중…</p>;
  const word = q.trim().toLowerCase();
  const shown = data.scored
    .filter((r) => (!personal || isPersonalCar(r)) && (!withPhoto || r.img) && (!word || `${r.group} ${r.name}`.toLowerCase().includes(word)))
    .sort(RESULT_SORTS[sort].by);
  const s = scorecard(shown);

  return (
    <>
      <p className="summary">
        경매가 끝나기 전에 저장해 둔 예상가를 실제 낙찰가와 나란히 놓았습니다. 예상가는 결과를 본 뒤 고치지 않습니다. 예상가를 남기지 못한 지난 낙찰은 <Link href="/">검색</Link>에서 볼 수 있습니다.{!!data.scrapSold && ` 마감 전에 폐차 조건을 알아 예상가를 내지 않은 ${data.scrapSold.toLocaleString()}건은 넣지 않았습니다.`}
      </p>
      <div className="filters">
        <label>차 이름<input type="search" value={q} placeholder="예: 모닝" onChange={(e) => setQ(e.target.value)} /></label>
        <label>차종
          <select value={personal ? "personal" : "all"} onChange={(e) => setPersonal(e.target.value === "personal")}>
            <option value="all">전체</option>
            <option value="personal">승용차·SUV</option>
          </select>
        </label>
        <label>사진
          <select value={withPhoto ? "photo" : "all"} onChange={(e) => setWithPhoto(e.target.value === "photo")}>
            <option value="all">전체</option>
            <option value="photo">사진 있는 차만</option>
          </select>
        </label>
        <label>순서
          <select value={sort} onChange={(e) => setSort(e.target.value as ResultSort)}>
            {Object.entries(RESULT_SORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
      </div>
      <p className="summary" role="status">
        {s === null ? "조건에 맞는 낙찰 결과가 없습니다."
          : <>{s.n.toLocaleString()}대 · 오차 중앙값 <strong>{pctText(s.medianApe)}</strong> · 오차 20% 이내 {pctText(s.within20)} · 80% 범위 적중 {pctText(s.inBand)}</>}
      </p>
      <div className="cards">
        {shown.map((r) => {
          const title = `${r.group}${r.year ? ` · ${r.year}년식` : ""}`;
          return (
            <article className="card" key={r.id}>
              <CarPhoto title={title} img={r.img} photo={r.photo} onOpen={openPhoto} />
              <div className="card-body">
                <h3>{title}</h3>
                <p className="sub">{r.name}</p>
                <p className="meta">{[r.km !== null && km(r.km), r.region, r.property].filter(Boolean).join(" · ")}</p>
                <dl className="prices">
                  <div><dt><i className="key guess" />예상가</dt><dd>{won(r.predicted)}</dd></div>
                  <div><dt><i className="key real" />실제 낙찰가</dt><dd className="pred">{won(r.actual)}</dd></div>
                </dl>
                <RangeBar r={r} />
                <p className="meta"><strong>{verdict(r)}</strong> · 80% 범위 {inBand(r) ? "안" : "밖"}</p>
                <p className="meta">80% 범위 {won(r.low)}~{won(r.high)}</p>
                <p className="meta">최저입찰가 {won(r.minBid)}</p>
                <p className="meta">개찰 {r.opened} · 예상 {r.predictedAt.slice(0, 10)}</p>
              </div>
            </article>
          );
        })}
      </div>
      <p className="summary">사진 주소는 2026-12-17부터 저장해서 그 전에 끝난 경매에는 사진이 없습니다.</p>
      {dialog}
    </>
  );
}
