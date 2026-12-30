import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import { Suspense } from "react";
import { decodeBids } from "../lib/data";
import { firstView } from "../lib/search";
import { SearchBody, SearchView } from "./SearchView";

export default function SearchPage() {
  // npm run export가 만든 파일. 첫 화면에 보일 50건과 선택지만 HTML에 담는다
  const first = firstView(decodeBids(JSON.parse(readFileSync(join(process.cwd(), "public/data/bids.json"), "utf8"))));
  return (
    <>
      <h1>공공기관이 내놓은 중고차, 얼마까지 써도 될까?</h1>
      <p>온비드에 나온 차량 공매를 모아, 지난 낙찰가로 예상 가격을 냅니다.</p>
      <div className="start">
        <Link href="/live"><strong>지금 나온 차 보기 →</strong><span>사진, 최저입찰가, 예상 낙찰가</span></Link>
        <Link href="/advice"><strong>얼마까지 써도 될지 계산 →</strong><span>소매가와 수리비를 넣어 최대 입찰가 계산</span></Link>
        <Link href="/estimate"><strong>내 조건으로 시세 보기 →</strong><span>모델, 연식, 주행거리로 예상 낙찰가</span></Link>
      </div>
      <h2>지난 낙찰 검색</h2>
      <p className="summary">
        공공기관이 쓰다 처분한 차(불용품, 낙찰의 약 86%)와 압류·국공유 재산 차량의 공매 결과입니다. 법원 경매는 포함하지 않습니다.
      </p>
      <Suspense fallback={<SearchBody first={first} result={first.result} />}>
        <SearchView first={first} />
      </Suspense>
    </>
  );
}
