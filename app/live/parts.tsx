"use client";
import { useEffect, useState } from "react";
import type { Listing } from "../../lib/data";
import { stateLines, warnings, type CarDetail } from "../../lib/detail";
import { LOT_OR_SCRAP } from "../../lib/estimate";
import { kstNow, voidReason } from "../../lib/live";

// /live 목록과 /car 상세 화면이 같이 쓰는 조각

export const carTitle = (l: Pick<Listing, "group" | "year" | "name">) => (l.group ? `${l.group}${l.year ? ` · ${l.year}년식` : ""}` : l.name);

// 열어 둔 사이 마감된 차도 바뀌게 1분마다 다시 본다
export function useNow() {
  const [now, setNow] = useState(() => kstNow());
  useEffect(() => { const t = setInterval(() => setNow(kstNow()), 60_000); return () => clearInterval(t); }, []);
  return now;
}

export function StaleNote({ at, now }: { at: string; now: string }) {
  const days = Math.floor((Date.parse(now) - Date.parse(at)) / 86400_000);
  return days < 1 ? null : <p className="note stale" role="status"><strong>{days}일 넘게 새로 받지 못한 목록입니다.</strong> 그 뒤에 낙찰되거나 취소된 차, 새로 나온 차는 반영되지 않았습니다.</p>;
}

export function predictionNote(l: Listing) {
  const v = voidReason(l);
  if (v) return v;
  if (l.special) return "특수 개조·용도 차량이라 예측 안 함";
  if (LOT_OR_SCRAP.test(l.name)) return "여러 대 묶음·폐차 조건이라 예측 안 함";
  if (l.predicted === null) return l.group ? "연식·주행거리 없음 또는 학습 데이터 부족" : "모델 계열을 알 수 없음";
  if (l.minBid !== null && l.predicted < l.minBid) return "예상가가 최저입찰가보다 낮음: 유찰 가능성";
  return "";
}

// 목록 카드: 주의 조건만. 나머지 공고 글은 상세 화면에 있다
export function Warnings({ d }: { d: CarDetail | undefined }) {
  if (!d) return <p className="meta">공고 글을 아직 받지 못함</p>;
  const warn = warnings(d);
  return warn.length === 0 ? null : <div className="notice"><div className="warn"><strong>⚠ 주의 조건</strong>{warn.map((w) => <p key={w}>{w}</p>)}</div></div>;
}

// 공고 글은 원문 그대로만 보인다. 못 받은 것과 공고에 없는 것을 구분하고, 주의 줄이 없다고 '문제 없음'이라 하지 않는다.
export function Notice({ d }: { d: CarDetail | undefined }) {
  if (!d) return <p className="meta">공고 글을 아직 받지 못함</p>;
  const state = stateLines(d);
  const parts = ([["유의사항", d.cautions], ["기타사항", d.etc], ["부대조건", d.terms === d.cautions ? null : d.terms]] as const).filter(([, t]) => t);
  return (
    <div className="notice">
      <Warnings d={d} />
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
