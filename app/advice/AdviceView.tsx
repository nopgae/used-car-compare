"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { answer, blockReason, encarUrl, facts, findings, formOf, inputOf, judge, nextStep, QUESTIONS, rooms, sideCosts, SOURCES, span, toRange, toWon, VERDICT, type Finding, type Form, type Pair, type Result, type Source } from "../../lib/advice";
import type { Listing, LiveFile } from "../../lib/data";
import { km, won } from "../../lib/format";
import { byCar, closedItems, collectedAt, findCar, isPersonalCar, openRounds, roundState, voidReason } from "../../lib/live";
import { biasNote } from "../../lib/mlops";
import { savedForms, saveForm } from "../../lib/saved";
import { useLive } from "../../lib/useData";
import { CarPhoto, useLightbox } from "../Lightbox";
import { carTitle, predictionNote, StaleNote, useNow } from "../live/parts";
import { LoadError, Loading } from "../state";

export function AdviceView() {
  const item = useSearchParams().get("id");
  const { data, error } = useLive();
  const now = useNow();
  if (error) return <LoadError error={error} />;
  if (!data) return <Loading />;
  if (!item) return <Picker data={data} now={now} />;
  const found = findCar(data, item, now);
  if (found.kind !== "listed") {
    return (
      <>
        <h1>{found.kind === "sold" ? "이미 낙찰된 차입니다" : "지금 목록에 없는 차입니다"}</h1>
        <p>{found.kind === "sold" ? `${found.sold.opened.slice(0, 10)}에 ${won(found.sold.actual)}에 낙찰됐습니다.` : "낙찰됐거나 공고가 취소됐을 수 있습니다."}</p>
        <p><Link href="/advice">다른 차 고르기</Link></p>
      </>
    );
  }
  return <Advice key={item} item={item} l={found.car} ended={found.ended} data={data} now={now} />;
}

function Picker({ data, now }: { data: LiveFile; now: string }) {
  const [q, setQ] = useState("");
  const cars = byCar(openRounds(data.listings, now)).filter((l) => isPersonalCar(l) && !blockReason(l, data.details?.[l.id.split("~")[0]]));
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = cars.filter((l) => words.every((w) => `${carTitle(l)} ${l.name} ${l.region}`.toLowerCase().includes(w)));
  return (
    <>
      <h1>입찰 판단: 얼마까지 적어도 될까</h1>
      <p>차를 고르면 공고 글에서 고칠 곳을 찾고, 소매가에서 수리비와 세금을 빼 최대 입찰가를 계산합니다. 소매가는 엔카 같은 곳에서 본 값을 직접 넣습니다.</p>
      <StaleNote at={collectedAt(data)} now={now} />
      <Mine data={data} now={now} />
      <label className="field pick-q"><span>차 이름이나 지역으로 찾기</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 모닝 경기" /></label>
      <p className="summary" role="status">입찰 중이거나 예정인 승용차·SUV {shown.length}대{words.length > 0 && ` (전체 ${cars.length}대)`}, 마감이 빠른 순. 폐차 조건과 묶음 매각은 뺐습니다.</p>
      {shown.length === 0 && <p>{cars.length ? "맞는 차가 없습니다. 다른 말로 찾아 보세요." : "지금 받아 둔 목록에 마감 전인 차가 없습니다."}</p>}
      <ul className="pick">
        {shown.map((l) => {
          const f = findings(l, data.details?.[l.id.split("~")[0]]), first = f.some((x) => x.kind === "inspect");
          return (
            <li key={l.id}>
              <Link href={`/advice?id=${encodeURIComponent(l.id.split("~")[0])}`}>
                <strong>{carTitle(l)}</strong>
                <span>{[l.km !== null && km(l.km), l.region, l.bidEnd && `마감 ${l.bidEnd.slice(5)}`].filter(Boolean).join(" · ")}</span>
                <span>최저 {won(l.minBid)}{l.predicted !== null && !voidReason(l) && ` · 예상 ${won(l.predicted)}`}</span>
                <span className="tag">{first ? "점검 먼저" : f.length ? `고칠 곳 ${f.length}` : "고칠 곳 안 적힘"}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Num({ label, value, onChange, unit = "만원", hideLabel }: { label: string; value: string; onChange: (v: string) => void; unit?: string; hideLabel?: boolean }) {
  const bad = value.trim() !== "" && toWon(value) === null;
  return (
    <label className="field">
      <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
      <span className="unit"><input inputMode="decimal" value={value} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value)} />{unit}</span>
      {bad && <em role="alert">0 이상의 숫자만 넣어 주세요</em>}
    </label>
  );
}
const PairInput = ({ label, value, onChange }: { label: string; value: Pair; onChange: (v: Pair) => void }) => (
  <div className="pair" role="group" aria-label={label}>
    <Num label={`${label} 낮음`} hideLabel value={value.low} onChange={(low) => onChange({ ...value, low })} />
    <span aria-hidden="true">~</span>
    <Num label={`${label} 높음`} hideLabel value={value.high} onChange={(high) => onChange({ ...value, high })} />
  </div>
);

// 이 기기에서 소매가를 넣어 본 차들을 나란히. 계산은 차 화면과 같은 함수로 다시 한다
function Mine({ data, now }: { data: LiveFile; now: string }) {
  const [saved, setSaved] = useState(savedForms);
  const rows = Object.entries(saved).reverse().map(([item, form]) => {
    const found = findCar(data, item, now);
    if (found.kind !== "listed") return { item, title: found.kind === "sold" ? carTitle(found.sold) : `목록에서 빠진 차(${item})`, gone: found.kind === "sold" ? `${won(found.sold.actual)}에 낙찰됨` : "낙찰됐거나 취소됨" };
    const l = found.car, d = data.details?.[item], f = findings(l, d), predicted = voidReason(l) ? null : l.predicted;
    const input = inputOf(l, d, f, formOf(l, f, form), predicted);
    const r = judge(input);
    return input.retail.length ? { item, title: carTitle(l), l, predicted, r, todo: r.verdict === "unknown" ? nextStep(input, r) : null, ended: found.ended } : null;
  }).filter((r) => r !== null);
  if (!rows.length) return null;
  return (
    <section className="mine">
      <h2>내가 계산해 본 차</h2>
      <p className="summary">이 기기에만 남아 있습니다. 최근에 고친 순.</p>
      <ul>
        {rows.map((x) => (
          <li key={x.item}>
            <Link href={`/advice?id=${encodeURIComponent(x.item)}`}>{x.title}</Link>
            {x.l ? (
              <dl>
                <div><dt>결론</dt><dd>{VERDICT[x.r.verdict]}</dd></div>
                <div><dt>{x.r.known ? "알려진 수리비만 뺀 값" : "최대 입찰가"}</dt><dd>{x.r.max || x.r.known ? span((x.r.max ?? x.r.known)!) : "-"}</dd></div>
                <div><dt>예상 낙찰가</dt><dd>{x.predicted === null ? "없음" : won(x.predicted)}</dd></div>
                <div><dt>최저입찰가</dt><dd>{x.l.minBid === null ? "비공개" : won(x.l.minBid)}</dd></div>
                <div><dt>입찰 마감</dt><dd>{x.ended ? "마감됨" : x.l.bidEnd?.slice(5) ?? "-"}</dd></div>
                {x.todo && !x.ended && <div className="todo"><dt>다음에 할 일</dt><dd>{x.todo}</dd></div>}
              </dl>
            ) : <p>{x.gone}</p>}
            <button type="button" className="secondary" aria-label={`${x.title} 지우기`} onClick={() => { saveForm(x.item, null); setSaved(savedForms()); }}>지우기</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
const Src = ({ s }: { s: Source }) => <>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</a> : s.name} ({s.date})</>;

function Advice({ item, l, ended, data, now }: { item: string; l: Listing; ended: boolean; data: LiveFile; now: string }) {
  const d = data.details?.[item], found = findings(l, d), read = facts(l, d), block = blockReason(l, d);
  const predicted = voidReason(l) ? null : l.predicted, bias = biasNote(data.scored)?.full ?? null;
  const [form, setForm] = useState<Form>(() => formOf(l, found, savedForms()[item]));
  const set = (part: Partial<Form>) => { const next = { ...form, ...part }; setForm(next); saveForm(item, next); };
  const { retail, costs, quote, extra, tax, transfer, tow, other, margin } = form;
  const [copied, setCopied] = useState("");
  const [asked, setAsked] = useState<string[]>([QUESTIONS[0]]);
  const [q, setQ] = useState("");
  const [openPhoto, dialog] = useLightbox();
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asked.length > 1 && log.current) log.current.scrollTop = log.current.scrollHeight; }, [asked]);

  const inspect = found.filter((f) => f.kind === "inspect"), rest = found.filter((f) => f.kind !== "inspect");
  const input = inputOf(l, d, found, form, predicted), { repairs } = input;
  const result = judge(input), ctx = { input, result, bias, facts: read };
  const ask = (text: string) => { const t = text.trim(); if (t) { setAsked((a) => [...a.slice(-19), t]); setQ(""); } };
  const title = carTitle(l), pay = SOURCES, ready = input.retail.length > 0, side = sideCosts(input, result);
  const accident = read.find((f) => f.label === "사고")?.value === "있다고 적힘";
  const terms = [l.group ?? l.name, l.year && `${l.year}년식`, l.km !== null && `${km(l.km)} 안팎`, accident && "사고 이력 있는 차"].filter(Boolean).join(" · ");
  const copy = () => { (navigator.clipboard?.writeText(terms) ?? Promise.reject()).then(() => setCopied("복사했습니다"), () => setCopied("복사하지 못했습니다. 위 글을 길게 눌러 복사하세요")); };
  const next = nextStep(input, result);
  const silent = read.filter((f) => f.value === null).map((f) => f.label);

  return (
    <article className="advice">
      <p><Link href="/advice">← 다른 차 고르기</Link></p>
      <StaleNote at={collectedAt(data)} now={now} />
      <header className="advice-head">
        <div className="card"><CarPhoto big title={title} car={l} onOpen={openPhoto} /></div>
        <div>
          <h1>{title}</h1>
          <p className="summary">{[title !== l.name && l.name, l.km !== null && km(l.km), l.region].filter(Boolean).join(" · ")}</p>
          <p>{ended && <span className="closed">마감됨</span>} 입찰 마감 <strong>{l.bidEnd ?? "-"}</strong></p>
          {ended ? <p>지금은 입찰할 수 없습니다. 결과는 아직 받지 못했습니다.</p>
            : roundState(l, closedItems(data.listings, now), now) === "unknown" && <p>앞 회차가 끝났습니다. 거기서 낙찰됐으면 이 회차는 열리지 않습니다.</p>}
          <p className="links"><Link href={`/car?id=${encodeURIComponent(item)}`}>차 자세히 보기</Link>{l.url && <a href={l.url} target="_blank" rel="noopener noreferrer">온비드 공고 ↗</a>}</p>
        </div>
      </header>

      <div className="advice-cols">
        <section className={`verdict ${ready ? result.verdict : ""}`}>
          {!block && (
            <>
              <h2>{ready ? "같은 차의 소매가" : "엔카에서 비슷한 차 가격을 보고 넣어 주세요"}</h2>
              <p>고를 조건: <strong>{terms}</strong></p>
              <p className="links">
                <a className="button" href={encarUrl(l)} target="_blank" rel="noopener noreferrer">엔카 열기 ↗</a>
                <a href={`https://search.naver.com/search.naver?query=${encodeURIComponent(`${l.group ?? l.name} ${l.year ? `${l.year}년식 ` : ""}중고차 시세`)}`} target="_blank" rel="noopener noreferrer">다른 시세 검색 ↗</a>
                <button type="button" className="secondary" onClick={copy}>조건 복사</button><span role="status">{copied}</span>
              </p>
              <div className="three">{retail.map((v, i) => <Num key={i} label={`본 가격 ${i + 1}`} value={v} onChange={(x) => set({ retail: retail.map((o, j) => (j === i ? x : o)) })} />)}</div>
              {!ready && <p className="summary">한 칸만 넣어도 됩니다. 엔카에서는 위 조건을 직접 고르세요. 이 사이트는 엔카의 가격을 가져오지 않습니다. 넣은 값은 이 기기에만 남습니다.</p>}
            </>
          )}
          <div className={block ? undefined : "result"} aria-live="polite">
            {block ? <><p className="verdict-word">계산하지 않음</p><p>{block}</p>{next && <p className="next"><strong>다음에 할 일</strong> {next}</p>}</>
              : ready && <><p className="verdict-word">{VERDICT[result.verdict]}</p>
                {found.length === 0 && <p className="unseen">차 상태는 확인 안 됨{accident && ", 사고 이력 있음"}. 현장에서 보고 결정하세요.</p>}
                <p>{result.why}</p>{next && <p className="next"><strong>다음에 할 일</strong> {next}</p>}<ul className="rooms">{rooms(input, result).map((t) => <li key={t}>{t}</li>)}</ul></>}
            <dl className="tiles">
              {result.max && <div className="main"><dt>최대 입찰가</dt><dd>{span(result.max)}</dd></div>}
              {result.known && <div className="main partial"><dt>알려진 수리비만 뺀 값</dt><dd>{span(result.known)}<small>최대 입찰가가 아닙니다. 모르는 항목의 견적만큼 더 낮춰야 합니다.</small></dd></div>}
              <div><dt>예상 낙찰가</dt><dd>{predicted === null ? "없음" : won(predicted)}</dd></div>
              <div><dt>최저입찰가</dt><dd>{l.minBid === null ? "비공개" : won(l.minBid)}</dd></div>
            </dl>
            <Line r={result} minBid={l.minBid} predicted={predicted} />
            {!ready && result.need && result.target !== null && <p className="note">{won(result.target)}에 낙찰받는다면, 같은 차의 소매가가 <strong>{span(result.need)}</strong>은 돼야 본전입니다.</p>}
            {!block && input.margin > 0 && (ready || result.need) && <p className="summary">여유 {won(input.margin)} 포함</p>}
            {predicted === null && !block && <p className="summary">예상가 없음: {predictionNote(l)}</p>}
          </div>
          <ul className="plain">
            {bias && predicted !== null && <li>{bias}</li>}
            <li>공매 차는 현 상태 그대로 넘기고 보증과 환불이 없습니다. 차를 보기 전의 참고용 계산이며, 투자나 구매를 권하는 것이 아닙니다.</li>
          </ul>
        </section>

        <div>
          <section className="chat">
            <h2>물어보기</h2>
            <p className="summary">정해진 질문만 알아듣고, 지금 넣은 값의 계산 결과로 답합니다. 값을 고치면 답도 바뀝니다.</p>
            <div className="chat-log" ref={log} role="log" tabIndex={0} aria-label="질문과 답">
              {asked.map((t, i) => (
                <div key={i}><p className="q">{t}</p><div className="a">{answer(t, ctx).map((s, j) => <p key={j}>{s}</p>)}</div></div>
              ))}
            </div>
            <div className="chips">{QUESTIONS.map((t) => <button type="button" key={t} onClick={() => ask(t)}>{t}</button>)}</div>
            <form onSubmit={(e: FormEvent) => { e.preventDefault(); ask(q); }}>
              <label className="sr-only" htmlFor="ask">질문</label>
              <input id="ask" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} placeholder="예: 수리비 감안하면 얼마까지?" autoComplete="off" />
              <button type="submit">묻기</button>
            </form>
          </section>
          <section>
            <h2>공고에서 읽은 차 상태</h2>
            {!d && <p className="note">공고 글을 아직 받지 못했습니다. 아래는 물건 정보만 본 것입니다.</p>}
            <dl className="facts">
              {read.filter((f) => f.value !== null).map((f) => (
                <div key={f.label}><dt>{f.label}</dt><dd>{f.value}{f.line && <q>{f.line}</q>}</dd></div>
              ))}
              {silent.length > 0 && <div><dt>안 적힘</dt><dd>{silent.join(", ")}</dd></div>}
            </dl>
            <p className="summary">정해 둔 표현만 찾으므로 놓친 것이 있을 수 있습니다. {d?.appraisals.length ? <>감정평가서는 읽지 않았으니 직접 보세요: {d.appraisals.map((a, i) => <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer">감정평가서{d.appraisals.length > 1 && ` ${i + 1}`} ↗ </a>)}</> : "첨부 파일은 읽지 않았습니다."}</p>
          </section>

          {!block && (
            <>
              <section>
                <h2>예상 수리비 {result.repair && repairs.length > 0 && <small>{span(result.repair)}</small>}</h2>
                <p className="summary">차를 보기 전의 추정입니다. 모든 칸을 고칠 수 있습니다.</p>
                {found.length === 0 && <p>공고 글에서 고칠 곳을 찾지 못했습니다. 이상이 없다는 뜻은 아닙니다.</p>}
                {inspect.length > 0 && (
                  <div className="item first">
                    <p><strong>점검 먼저: {inspect.map((f) => f.label).join(", ")}</strong></p>
                    {[...new Set(inspect.flatMap((f) => f.lines))].map((s) => <q key={s}>{s}</q>)}
                    <p>고치는 값을 미리 말할 수 없습니다. 정비사와 함께 보고, 받은 견적을 넣으면 계산합니다.</p>
                    <PairInput label="점검 뒤 받은 견적" value={quote} onChange={(v) => set({ quote: v })} />
                  </div>
                )}
                {rest.map((f) => <Item key={f.key} f={f} value={costs[f.key]} onChange={(v) => set({ costs: { ...costs, [f.key]: v } })} />)}
                <div className="item">
                  <p><strong>그 밖의 수리비</strong></p>
                  <PairInput label="그 밖의 수리비" value={extra} onChange={(v) => set({ extra: v })} />
                  <p className="summary">현장이나 감정평가서에서 더 찾은 것이 있으면 넣으세요.</p>
                </div>
              </section>

              <details className="fold">
                <summary>세금과 부대비용 {side && <small>{span(side.total)} ({won(side.bid)}에 살 때)</small>}</summary>
                <div className="item"><Num label="취득세율(낙찰가에 붙음)" unit="%" value={tax} onChange={(v) => set({ tax: v })} /><p className="summary"><Src s={pay.tax} /> · <Src s={pay.taxBase} />. 감면은 넣지 않았습니다. 기관이 아닌 회사가 파는 차는 기준이 다를 수 있습니다.</p></div>
                <div className="item"><Num label="이전등록비" value={transfer} onChange={(v) => set({ transfer: v })} /><p className="summary"><Src s={pay.transfer} />를 더해 올린 값입니다.</p></div>
                <div className="item"><p>탁송비</p><PairInput label="탁송비" value={tow} onChange={(v) => set({ tow: v })} /><p className="summary"><Src s={pay.towLow} /> · <Src s={pay.towHigh} />. 거리에 맞게 고치세요. 제주와 견인은 더 듭니다.</p></div>
                <div className="item"><Num label="공채·보관료 등 그 밖의 비용" value={other} onChange={(v) => set({ other: v })} /><p className="summary">공채는 지역과 배기량마다 달라 비워 두었습니다. 비우면 0원으로 계산합니다.</p></div>
                <div className="item"><Num label="여유 금액" value={margin} onChange={(v) => set({ margin: v })} /><p className="summary">보증이 없는 만큼 남겨 둘 돈입니다. 비우면 0원으로 계산합니다.</p></div>
                <p className="summary">최대 입찰가 = (소매로 살 때 드는 돈 − 수리비 − 이전등록비 − 탁송비 − 그 밖의 비용 − 여유 금액) ÷ (1 + 취득세율). 소매로 살 때 드는 돈 = 소매가 × (1 + 취득세율) + 이전등록비. 소매로 사도 세금은 내므로 실제로 드는 돈끼리 견줍니다. 낮은 값은 소매가가 가장 낮고 비용이 가장 많이 드는 경우, 높은 값은 그 반대입니다.</p>
              </details>
            </>
          )}
        </div>
      </div>
      {dialog}
    </article>
  );
}

function Item({ f, value, onChange }: { f: Finding; value: Pair; onChange: (v: Pair) => void }) {
  return (
    <div className="item">
      <p><strong>{f.label}</strong>{f.kind === "ask" && !toRange(value) && <span className="tag">견적 필요</span>}</p>
      {f.lines.map((s) => <q key={s}>{s}</q>)}
      <PairInput label={f.label} value={value} onChange={onChange} />
      <p className="summary">{f.source ? <>출처: <Src s={f.source} /></> : f.kind === "option" ? "타는 데 꼭 필요한 수리는 아니라, 비우면 0원으로 계산합니다." : "이 차에 맞는 금액의 출처를 찾지 못했습니다. 견적을 받아 넣으세요."}</p>
    </div>
  );
}

// 세 값을 한 줄에 놓는다. 숫자는 위 칸에 글로 있으므로 그림은 화면 읽기에서 뺀다
function Line({ r, minBid, predicted }: { r: Result; minBid: number | null; predicted: number | null }) {
  if (!r.max || r.max.high <= 0) return null;
  const top = Math.max(r.max.high, minBid ?? 0, predicted ?? 0) * 1.08, at = (n: number) => `${(Math.max(0, n) / top) * 100}%`;
  return (
    <div className="line" aria-hidden="true">
      <div className="track">
        <span className="band" style={{ left: at(r.max.low), width: `max(4px, ${((r.max.high - Math.max(0, r.max.low)) / top) * 100}%)` }} />
        {minBid !== null && <span className="mark min" style={{ left: at(minBid) }} />}
        {predicted !== null && <span className="mark guess" style={{ left: at(predicted) }} />}
      </div>
      <p><span><i className="band" />최대 입찰가</span>{predicted !== null && <span><i className="mark guess" />예상 낙찰가</span>}{minBid !== null && <span><i className="mark min" />최저입찰가</span>}</p>
    </div>
  );
}
