// MCP Apps 화면(ui://): 대화창 안에 뜨는 검색 결과, 낙찰가 추정, 두 차 비교. 숫자와 글은 모두 도구 결과에서 오고 여기서 새로 계산하지 않는다.
// 글은 전부 JSX로 넣는다(React가 이스케이프한다). dangerouslySetInnerHTML과 데이터로 만든 href는 쓰지 않는다.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { z } from "zod";
import { carTitle, StaleNote } from "../../app/live/parts";
import { km, won } from "../../lib/format";
import { kstNow, SCRAP_REASON, STATE_LABEL } from "../../lib/live";
import type { OUTPUT } from "../schemas";

export type SearchResult = z.infer<typeof OUTPUT.search_auctions>;
export type EstimateResult = z.infer<typeof OUTPUT.estimate_price>;
export type SimilarResult = z.infer<typeof OUTPUT.similar_cars>;
type Car = SearchResult["cars"][number];
// 화면이 호스트에 부탁하는 것. 호스트가 지원하지 않으면 없다
export type Host = { call?: (name: string, args: Record<string, unknown>) => Promise<unknown>; open?: (url: string) => void };

const p1 = (v: number) => `${(v * 100).toFixed(1)}%`;
// 공고 주소는 온비드 것만 연다(데이터가 잘못돼도 다른 곳으로 가지 않게)
export const noticeUrl = (url: string | null) => (url?.startsWith("https://www.onbid.co.kr/") ? url : null);

export function useCall<T>(host: Host, name: string, args: Record<string, unknown> | null) {
  const [s, set] = useState<{ data?: T; error?: string }>({}), key = JSON.stringify(args);
  useEffect(() => {
    if (!args || !host.call) return;
    let on = true;
    set({});
    host.call(name, args).then((d) => on && set({ data: d as T }), (e: Error) => on && set({ error: e.message }));
    return () => { on = false; };
  }, [host, name, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}

function Price({ e }: { e: { price: number; low80: number | null; high80: number | null } }) {
  // 최저입찰가가 예상 범위의 위 끝보다 높으면 세 값이 같다: 좁은 범위인 척하지 않는다
  if (e.low80 === e.high80 && e.low80 !== null) return <>낙찰된다면 <strong>{won(e.price)}</strong> 이상(유찰될 수 있음)</>;
  return <><strong>{won(e.price)}</strong>{e.low80 !== null && <> · 80% 범위 {won(e.low80)}~{won(e.high80)}</>}</>;
}

export function CasesTable({ rows }: { rows: SimilarResult["recentSales"]["rows"] }) {
  if (!rows.length) return <p>조건에 맞는 실제 낙찰 사례가 없습니다.</p>;
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="실제 낙찰 사례 표">
      <table>
        <thead><tr><th>개찰일</th><th>물건명</th><th className="num">연식</th><th className="num">주행거리</th><th className="num">낙찰가</th></tr></thead>
        <tbody>{rows.map((s, i) => <tr key={i}><td>{s.opened}</td><td className="name">{s.name}</td><td className="num">{s.year ?? "-"}</td><td className="num">{km(s.km)}</td><td className="num">{won(s.price)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

export function Estimate({ r, host }: { r: EstimateResult; host: Host }) {
  const cases = useCall<SimilarResult>(host, "similar_cars", { group: r.group, year: r.year, km: r.km }), v = r.validation;
  const byWindow = v.medianAbsPctErrorByWindow as { window: string; value: number }[] | undefined;
  const prop = v.property as { label: string; n: number; medianAbsPctError: number } | string | undefined;
  return (
    <main>
      <section className="estimate">
        <h1>{r.group} · {r.year}년식 · {km(r.km)}</h1>
        <p className="big">예상 공매 낙찰가 <Price e={r.estimate} /></p>
        {r.floorAppliedAt !== null && <p className="note">최저입찰가 {won(r.floorAppliedAt)}보다 낮게는 낙찰될 수 없어 그 아래로는 내리지 않았습니다.</p>}
        <h2>얼마나 맞나</h2>
        <dl className="prices three">
          <div><dt>오차 중앙값</dt><dd>{p1(v.medianAbsPctError)}</dd></div>
          <div><dt>±20% 안에 든 비율</dt><dd>{p1(v.within20pct)}</dd></div>
          <div><dt>80% 범위가 맞은 비율</dt><dd>{p1(v.interval80Coverage)}</dd></div>
        </dl>
        <p className="meta">{String(v.how ?? "")}</p>
        {typeof prop === "object" && <p className="meta">{prop.label} {prop.n.toLocaleString()}건만 보면 오차 중앙값 {p1(prop.medianAbsPctError)}</p>}
        {typeof prop === "string" && <p className="meta">{prop}</p>}
        {byWindow && <details><summary>기간별 오차</summary><ul>{byWindow.map((w) => <li key={w.window}>{w.window}: {p1(w.value)}</li>)}</ul></details>}
        <h2>실제 낙찰 사례</h2>
        {!host.call ? <p>이 앱에서는 화면이 사례를 불러올 수 없습니다. 대화에서 &ldquo;비슷한 낙찰 사례 보여 줘&rdquo;라고 물어보세요.</p>
          : cases.error ? <p role="alert">사례를 불러오지 못했습니다: {cases.error}</p>
          : !cases.data ? <p role="status">사례를 불러오는 중…</p>
          : <><p className="summary">{cases.data.recentSales.rule}</p><CasesTable rows={cases.data.recentSales.rows} /></>}
        <p className="summary">낙찰 {r.trainedOn.toLocaleString()}건으로 만든 추정값이고 확정 가격이 아닙니다. 시중 시세가 아니라 공매 낙찰가이고, 차 상태, 사고 이력, 옵션은 들어 있지 않습니다.</p>
      </section>
    </main>
  );
}

function CarCard({ c, host, picked, full, toggle }: { c: Car; host: Host; picked: boolean; full: boolean; toggle: () => void }) {
  const title = carTitle(c), url = noticeUrl(c.url);
  return (
    <article className="card">
      <div className="card-body">
        <h2>{title}</h2>
        <p className="sub">{c.name}</p>
        <p className="meta">{[c.km !== null && km(c.km), c.region, c.property].filter(Boolean).join(" · ")}</p>
        <dl className="prices">
          <div><dt>최저입찰가</dt><dd>{won(c.minBid)}</dd></div>
          <div><dt>예상 낙찰가</dt><dd className="pred">{won(c.estimate?.price ?? null)}</dd></div>
        </dl>
        {c.estimate?.low80 != null && <p className="meta">80% 범위 {won(c.estimate.low80)}~{won(c.estimate.high80)}</p>}
        {!c.estimate && <p className="meta">{c.estimateVoid ?? "이 차는 예상가가 없음"}</p>}
        {c.estimate && c.minBid !== null && c.estimate.price < c.minBid && <p className="meta">예상가가 최저입찰가보다 낮음: 유찰 가능성</p>}
        {c.state === STATE_LABEL.before && <p className="meta">입찰 시작 전: <strong>{c.bidStart}</strong>부터</p>}
        {c.state === STATE_LABEL.unknown && <p className="note"><strong>앞 회차가 이미 끝났습니다.</strong> 거기서 낙찰됐으면 이 회차는 열리지 않습니다.</p>}
        <p className="meta">입찰 마감 <strong>{c.bidEnd ?? "-"}</strong>{c.rounds > 1 && <> · 이후 {c.rounds - 1}회차 공고됨(마지막 회차 최저입찰가 {won(c.lastMinBid)})</>}</p>
        <div className="links">
          <label className="tick"><input type="checkbox" checked={picked} disabled={full && !picked} onChange={toggle} aria-label={`${title} 비교에 넣기`} /> 비교에 넣기</label>
          {url && host.open && <button type="button" className="secondary" onClick={() => host.open!(url)} aria-label={`${title} 온비드 공고 열기`}>온비드 공고 ↗</button>}
        </div>
      </div>
    </article>
  );
}

export function Search({ first, args, host }: { first: SearchResult; args: Record<string, unknown>; host: Host }) {
  const [r, setR] = useState(first), [picks, setPicks] = useState<Car[]>([]), [comparing, setComparing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const top = useRef<HTMLHeadingElement>(null), size = Number(args.limit ?? 10);
  const go = async (offset: number) => {
    setBusy(true); setError("");
    try { setR((await host.call!("search_auctions", { ...args, offset })) as SearchResult); top.current?.focus(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  if (comparing && picks.length === 2) return <Compare cars={[picks[0], picks[1]]} host={host} back={() => setComparing(false)} />;
  const toggle = (c: Car) => setPicks((p) => (p.some((x) => x.id === c.id) ? p.filter((x) => x.id !== c.id) : [...p, c]));
  return (
    <main>
      <h1 ref={top} tabIndex={-1}>찾은 차 {r.matched.toLocaleString()}대{r.matched > r.cars.length && ` 중 ${r.offset + 1}~${r.offset + r.cars.length}번째`}</h1>
      <p className="summary">{r.dataAsOf}에 받은 목록{r.notOpenYet > 0 && ` · 입찰 시작 전 ${r.notOpenYet}대`}{r.maybeSold > 0 && ` · 앞 회차가 끝나 낙찰됐을 수 있는 차 ${r.maybeSold}대`}</p>
      <StaleNote at={r.dataAsOf.replace(" KST", "")} now={kstNow()} />
      <div className="result-bar pick-bar">
        <span role="status">{picks.length ? `비교할 차: ${picks.map(carTitle).join(", ")}${picks.length < 2 ? " (한 대 더 고르세요)" : ""}` : "비교할 차를 두 대 고르세요"}</span>
        <button type="button" className="secondary" disabled={picks.length !== 2} onClick={() => setComparing(true)}>두 차 비교</button>
      </div>
      <div className="cards">{r.cars.map((c) => <CarCard key={c.id} c={c} host={host} picked={picks.some((x) => x.id === c.id)} full={picks.length === 2} toggle={() => toggle(c)} />)}</div>
      {error && <p role="alert">목록을 불러오지 못했습니다: {error}</p>}
      {host.call && (r.offset > 0 || r.nextOffset !== null) && (
        <nav className="pager" aria-label="쪽 넘기기">
          <button type="button" className="secondary" disabled={busy || r.offset === 0} onClick={() => go(Math.max(0, r.offset - size))}>이전</button>
          <button type="button" className="secondary" disabled={busy || r.nextOffset === null} onClick={() => go(r.nextOffset!)}>다음</button>
        </nav>
      )}
      <p className="summary">예상 낙찰가는 추정값입니다. 차 상태와 사고 이력은 들어 있지 않으니 입찰 전에 온비드 공고문을 확인하세요.</p>
    </main>
  );
}

// 폐차 조건 등으로 예상가를 내지 않는 차는 다시 계산하지 않는다(docs/adr/0017)
const canPrice = (c: Car) => !c.estimateVoid && c.group !== null && c.year !== null && c.km !== null;
export const priceArgs = (c: Car) => (canPrice(c) ? { group: c.group, year: c.year, km: c.km, ...(c.minBid && { minBid: c.minBid }), ...(c.property && { property: c.property }) } : null);

export function Compare({ cars, host, back }: { cars: [Car, Car]; host: Host; back: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  const same = (c: Car) => (canPrice(c) ? { group: c.group, year: c.year, km: c.km } : null);
  const now = [useCall<EstimateResult>(host, "estimate_price", priceArgs(cars[0])), useCall<EstimateResult>(host, "estimate_price", priceArgs(cars[1]))];
  const sold = [useCall<SimilarResult>(host, "similar_cars", same(cars[0])), useCall<SimilarResult>(host, "similar_cars", same(cars[1]))];
  const wait = (i: number, s: { error?: string; data?: unknown }, show: () => ReactNode) =>
    !canPrice(cars[i]) ? cars[i].estimateVoid ?? "계산할 수 없는 차" : !host.call ? "이 앱에서는 불러올 수 없음" : s.error ? s.error : !s.data ? "불러오는 중…" : show();
  const row = (label: string, cell: (c: Car, i: number) => ReactNode) => <tr key={label}><th scope="row">{label}</th>{cars.map((c, i) => <td key={i}>{cell(c, i)}</td>)}</tr>;
  return (
    <main>
      <p><button type="button" className="secondary" onClick={back}>← 목록으로</button></p>
      <h1 ref={title} tabIndex={-1}>두 차 비교</h1>
      <div className="table-wrap">
        <table className="compare two">
          <thead><tr><td />{cars.map((c, i) => <th scope="col" key={i}>{carTitle(c)}</th>)}</tr></thead>
          <tbody>
            {row("물건명", (c) => c.name)}
            {row("주행거리", (c) => km(c.km))}
            {row("지역 · 재산 유형", (c) => [c.region, c.property].filter(Boolean).join(" · ") || "-")}
            {row("최저입찰가", (c) => won(c.minBid))}
            {row("입찰 마감", (c) => <>{c.bidEnd ?? "-"}{c.state !== STATE_LABEL.open && <><br />{c.state}</>}</>)}
            {row("처음 본 날의 예상가", (c) => (c.estimate ? <Price e={c.estimate} /> : c.estimateVoid ?? "없음"))}
            {row("지금 다시 계산한 예상가", (_, i) => wait(i, now[i], () => <Price e={now[i].data!.estimate} />))}
            {row("이 계산의 오차 중앙값", (_, i) => wait(i, now[i], () => p1(now[i].data!.validation.medianAbsPctError)))}
            {row("실제 낙찰 사례(최근 3건)", (_, i) => wait(i, sold[i], () => {
              const rows = sold[i].data!.recentSales.rows.slice(0, 3);
              return rows.length ? <ul className="plain">{rows.map((s, k) => <li key={k}>{won(s.price)} <small>({s.opened}, {s.year ?? "-"}년식, {km(s.km)})</small></li>)}</ul> : "없음";
            }))}
          </tbody>
        </table>
      </div>
      {cars.some((c) => c.estimateVoid === SCRAP_REASON) && <p className="note">폐차 조건 매각은 폐차하는 값에 팔려 보통 차와 견줄 수 없습니다.</p>}
      <p className="summary">80% 범위가 겹치면 어느 쪽이 더 비싸게 팔릴지 말하기 어렵습니다.</p>
    </main>
  );
}

// 도구 결과의 모양을 보고 화면을 고른다
export function Screen({ data, args, host }: { data: unknown; args: Record<string, unknown>; host: Host }) {
  if (data && typeof data === "object" && "cars" in data) return <Search first={data as SearchResult} args={args} host={host} />;
  if (data && typeof data === "object" && "validation" in data) return <Estimate r={data as EstimateResult} host={host} />;
  return <main><p role="alert">이 결과는 화면으로 보여 줄 수 없습니다. 대화의 글을 봐 주세요.</p></main>;
}
