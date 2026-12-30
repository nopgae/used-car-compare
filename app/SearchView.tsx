"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { km, pct, won } from "../lib/format";
import { isFirstView, readFilters, search, type Filters, type FirstView } from "../lib/search";
import { formQuery, loadBids, useBids } from "../lib/useData";
import { LoadError, Loading } from "./state";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const SORT_LABELS = { recent: "최신 개찰순", price_asc: "낙찰가 낮은순", price_desc: "낙찰가 높은순", year_desc: "연식 최신순", km_asc: "주행거리 적은순" };

// 조건이 없는 첫 화면은 빌드 때 만든 50건을 그대로 쓰고, 조건·다음 쪽이 있을 때만 전체 낙찰을 받는다.
export function SearchView({ first }: { first: FirstView }) {
  const sp = useSearchParams();
  const f = readFilters((k) => sp.get(k));
  const plain = isFirstView(f);
  const { data: bids, error } = useBids(!plain);
  // 뒤로 가기로 조건이 바뀌면 입력칸도 그 조건으로 다시 그린다
  return <SearchBody key={sp.toString()} first={first} f={f} result={plain ? first.result : bids && search(bids, f)} error={error} />;
}

// Suspense fallback으로도 쓴다: 정적 HTML에 첫 화면이 들어가 스크립트가 돌기 전에 보인다.
export function SearchBody({ first, f = readFilters(() => null), result: r, error }: {
  first: FirstView; f?: Filters; result?: FirstView["result"]; error?: string;
}) {
  const router = useRouter();
  const pageHref = (p: number) => `?${new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page: String(p) })}`;

  return (
    <>
      <form className="filters" method="get" onFocus={() => { loadBids().catch(() => {}); }} onSubmit={(e) => window.history.pushState(null, "", `?${formQuery(e)}`)}>
        <label>제조사
          <select name="maker" defaultValue={f.maker}>
            <option value="">전체</option>
            {first.makers.map(([v, n]) => <option key={v} value={v}>{v} ({n.toLocaleString()})</option>)}
          </select>
        </label>
        <label>모델<input name="model" defaultValue={f.model} placeholder="예: 쏘나타" /></label>
        <label>차종
          <select name="category" defaultValue={f.category}>
            <option value="">전체</option>
            {first.categories.map(([v, n]) => <option key={v} value={v}>{v} ({n.toLocaleString()})</option>)}
          </select>
        </label>
        <label>연식 최소<input name="yearMin" inputMode="numeric" defaultValue={f.yearMin} placeholder="2015" /></label>
        <label>연식 최대<input name="yearMax" inputMode="numeric" defaultValue={f.yearMax} /></label>
        <label>주행거리 최대(km)<input name="kmMax" inputMode="numeric" defaultValue={f.kmMax} placeholder="100000" /></label>
        <label>낙찰가 최소(만원)<input name="priceMin" inputMode="numeric" defaultValue={f.priceMin} /></label>
        <label>낙찰가 최대(만원)<input name="priceMax" inputMode="numeric" defaultValue={f.priceMax} /></label>
        <label>정렬
          <select name="sort" defaultValue={f.sort}>
            {Object.entries(SORT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <button type="submit">검색</button>
      </form>

      {!r && (error ? <LoadError error={error} /> : <Loading what="낙찰 자료를" />)}
      {r && <>
      <form action={`${BASE}/compare/`} method="get" onSubmit={(e) => router.push(`/compare/?${formQuery(e)}`)}>
        <div className="result-bar">
          <p className="summary" role="status">낙찰 {r.total.toLocaleString()}건 · {r.page}/{r.pages}쪽</p>
          <button type="submit" className="secondary">선택한 차량 비교 (최대 3대)</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th><span className="sr-only">비교 선택</span></th>
                <th>개찰일</th><th>물건명</th><th className="num">낙찰가</th><th>제조사</th><th>모델</th><th>차종</th>
                <th className="num">연식</th><th className="num">주행거리</th><th className="num">감정가</th>
                <th className="num">감정가 대비</th><th className="num">입찰자</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((b) => (
                <tr key={b.id}>
                  <td><input type="checkbox" name="id" value={b.id} aria-label={`${b.name} 비교에 추가`} /></td>
                  <td>{b.opened.slice(0, 10)}</td>
                  <td className="name">{b.name}</td>
                  <td className="num"><strong>{won(b.price)}</strong></td>
                  <td>{b.maker ?? "-"}</td>
                  <td>{b.model ?? "-"}</td>
                  <td>{b.category ?? "-"}</td>
                  <td className="num">{b.year ?? "-"}</td>
                  <td className="num">{km(b.km)}</td>
                  <td className="num">{won(b.appraisal)}</td>
                  <td className="num">{pct(b.price, b.appraisal)}</td>
                  <td className="num">{b.bidders ?? "-"}</td>
                </tr>
              ))}
              {r.rows.length === 0 && <tr><td colSpan={12}>조건에 맞는 낙찰 건이 없습니다. 연식이나 가격 범위를 넓혀 보세요. <Link href="/">조건 지우기</Link></td></tr>}
            </tbody>
          </table>
        </div>
      </form>
      <nav className="pager" aria-label="페이지">
        {r.page > 1 && <Link href={pageHref(r.page - 1)}>← 이전</Link>}
        {r.page < r.pages && <Link href={pageHref(r.page + 1)}>다음 →</Link>}
      </nav>
      </>}
    </>
  );
}
