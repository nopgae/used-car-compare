"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { Listing } from "../../lib/data";
import { yearCheck } from "../../lib/estimate";
import { km, won } from "../../lib/format";
import { closedItems, collectedAt, findCar, floorNote, roundState, STATE_LABEL, voidReason } from "../../lib/live";
import { biasNote } from "../../lib/mlops";
import { useLive, useModels, useSimilar } from "../../lib/useData";
import { CarPhoto, useLightbox } from "../Lightbox";
import { carTitle, Notice, predictionNote, StaleNote, useNow } from "../live/parts";
import { LoadError, Loading } from "../state";

const back = <p><Link href="/live">← 진행 중 공매 목록</Link></p>;

export function CarView() {
  const item = useSearchParams().get("id") ?? "";
  const { data, error } = useLive();
  const { data: models } = useModels();
  const { data: similar, error: similarError } = useSimilar();
  const now = useNow();
  const [openPhoto, dialog] = useLightbox();
  if (error) return <>{back}<LoadError error={error} /></>;
  if (!data) return <>{back}<Loading /></>;
  const found = findCar(data, item, now), at = collectedAt(data);

  if (found.kind === "sold") {
    const r = found.sold;
    return (
      <>
        {back}
        <h1>{carTitle(r)}: 낙찰된 차입니다</h1>
        <p>{r.name}</p>
        <p>{r.opened.slice(0, 10)}에 <strong>{won(r.actual)}</strong>에 낙찰됐습니다. 마감 전 예상가는 {won(r.predicted)}이었습니다.</p>
        <p><Link href="/results">다른 낙찰 결과 보기</Link></p>
      </>
    );
  }
  if (found.kind === "missing") {
    return (
      <>
        {back}
        <h1>지금 목록에 없는 차입니다</h1>
        <p>{item ? "낙찰됐거나 공고가 취소됐을 수 있고, 주소가 잘못됐을 수도 있습니다." : "주소에 물건관리번호가 없습니다."} {at}에 받은 목록에서 찾았습니다.</p>
        <p><Link href="/live">진행 중 공매 보기</Link> · <Link href="/results">낙찰 결과 보기</Link> · <Link href="/">지난 낙찰 검색</Link></p>
      </>
    );
  }

  const { car: l, rounds, ended } = found, title = carTitle(l), isVoid = voidReason(l);
  const closed = closedItems(data.listings, now), state = roundState(l, closed, now);
  const label = (r: Listing) => (r.bidEnd && r.bidEnd < now ? "마감" : r.id !== l.id && state === "unknown" ? "앞에서 낙찰되면 열리지 않음" : STATE_LABEL[roundState(r, closed, now)]);
  const bias = biasNote(data.scored), hasPrice = l.predicted !== null && !isVoid;
  const model = models?.groups.find((g) => g.group === l.group), n = model?.n, yearNote = model && l.year ? yearCheck(model, l.year).note : null;
  const cases = similar?.[item];

  return (
    <article className="car">
      {back}
      <StaleNote at={at} now={now} />
      <div className="car-head">
        <div className="card"><CarPhoto big title={title} car={l} onOpen={openPhoto} /></div>
        <div>
          <h1>{title}</h1>
          {title !== l.name && <p className="summary">{l.name}</p>}
          <p>{[l.km !== null && km(l.km), l.region, l.property, l.org].filter(Boolean).join(" · ")}</p>
          <dl className="prices">
            <div><dt>최저입찰가</dt><dd>{won(l.minBid)}</dd></div>
            <div><dt>예상 낙찰가</dt><dd className="pred">{hasPrice ? won(l.predicted) : "-"}</dd></div>
          </dl>
          {ended ? <p className="note"><strong>공고된 회차가 모두 마감됐습니다.</strong> 결과는 아직 받지 못했습니다.</p> : (
            <p>{state === "before" && <>입찰 시작 <strong>{l.bidStart}</strong> · </>}입찰 마감 <strong>{l.bidEnd ?? "-"}</strong></p>
          )}
          {!ended && state === "unknown" && <p className="note"><strong>앞 회차가 이미 끝났습니다.</strong> 거기서 낙찰됐으면 이 회차는 열리지 않습니다.</p>}
          <p className="actions">
            <Link className="open-notice" href={`/advice?id=${encodeURIComponent(item)}`}>얼마까지 써도 될까?</Link>
            {l.url && <a className="open-notice second" href={l.url} target="_blank" rel="noopener noreferrer">온비드 공고 보기 ↗</a>}
          </p>
          {!l.url && <p className="summary">온비드 공고 주소를 아직 받지 못했습니다. 물건관리번호 {item}</p>}
        </div>
      </div>

      <section>
        <h2>예상 낙찰가와 근거</h2>
        {hasPrice ? (
          <>
            <p><strong>{won(l.predicted)}</strong>{l.low !== null && l.high !== null && l.low !== l.high && ` · 80% 범위 ${won(l.low)}~${won(l.high)}`}</p>
            {bias && <p className="note">{bias.full}</p>}
            <ul>
              <li>같은 계열({l.group})의 지난 낙찰로 만든 식에 {l.year}년식, {km(l.km)}, 마감 시점을 넣은 값입니다.{n && ` 지금 식은 낙찰 ${n.toLocaleString()}건으로 학습했습니다.`}</li>
              {yearNote && <li>{yearNote}</li>}
              {floorNote(l) && <li>{floorNote(l)}</li>}
              <li>처음 본 날 계산해 두고 바꾸지 않습니다. 차 상태, 사고 이력, 옵션은 들어 있지 않습니다.</li>
            </ul>
          </>
        ) : <p>{l.unseen ? l.unseen : l.scrap ? <><strong>{predictionNote(l)}</strong>. 폐차하는 조건으로 파는 차라 보통 낙찰가로 만든 식이 맞지 않습니다.</> : <>예상가가 없습니다. {predictionNote(l)}</>}</p>}
      </section>

      <section>
        <h2>비슷한 낙찰 사례</h2>
        {l.scrap && <p className="note">보통 매각도 섞인 사례라 이 차의 값을 짐작하는 데는 맞지 않습니다.</p>}
        {cases?.length ? (
          <>
            <p className="summary">같은 계열, 연식 ±1년, 주행거리 ±30%, 최근 순</p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>개찰일</th><th>물건명</th><th className="num">연식</th><th className="num">주행거리</th><th className="num">낙찰가</th></tr></thead>
                <tbody>
                  {cases.map((s) => (
                    <tr key={s.id}><td>{s.opened.slice(0, 10)}</td><td className="name">{s.name}</td><td className="num">{s.year}</td><td className="num">{km(s.km)}</td><td className="num">{won(s.price)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : <p>{similarError ? `사례를 불러오지 못했습니다: ${similarError}` : !similar ? "사례를 불러오는 중…" : "계열·연식·주행거리가 비슷한 낙찰을 찾지 못했습니다."}</p>}
      </section>

      {/* 상용 매물 사이트 가격은 가져오지 않는다(약관): 검색 링크만 건다 */}
      {l.group && <p><a href={`https://search.naver.com/search.naver?query=${encodeURIComponent(`${l.group} ${l.year ? `${l.year}년식 ` : ""}중고차 시세`)}`} target="_blank" rel="noopener noreferrer">시중 시세 검색 ↗</a></p>}

      <section>
        <h2>회차별 최저입찰가</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>입찰 마감</th><th className="num">최저입찰가</th><th>상태</th></tr></thead>
            <tbody>
              {rounds.map((r) => (
                <tr key={r.id} aria-current={r.id === l.id || undefined}><td>{r.bidEnd ?? "-"}</td><td className="num">{won(r.minBid)}</td><td className="name">{label(r)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {rounds.length > 1 && <p className="summary">앞 회차에서 낙찰되면 뒤 회차는 열리지 않습니다.{new Set(rounds.map((r) => r.bidEnd)).size < rounds.length && " 마감 시각이 같게 공고된 회차가 있어, 회차별 실제 시각은 온비드에서 확인하세요."}</p>}
      </section>

      <section>
        <h2>주의 조건과 차 상태</h2>
        <Notice d={data.details?.[item]} />
        <p className="summary">공고 글을 처음 본 날 그대로 옮긴 것입니다(사람 이름·연락처만 가림). 첨부 공고문에만 있는 조건은 여기 나오지 않습니다.</p>
      </section>
      {dialog}
    </article>
  );
}
