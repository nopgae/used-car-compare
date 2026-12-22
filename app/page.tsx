import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Suspense } from "react";
import { decodeBids } from "../lib/data";
import { firstView } from "../lib/search";
import { SearchBody, SearchView } from "./SearchView";

export default function SearchPage() {
  // npm run export가 만든 파일. 첫 화면에 보일 50건과 선택지만 HTML에 담는다
  const first = firstView(decodeBids(JSON.parse(readFileSync(join(process.cwd(), "public/data/bids.json"), "utf8"))));
  return (
    <>
      <h1>온비드 차량 공매 낙찰 검색</h1>
      <p className="summary">
        공공기관이 쓰다 처분한 차(불용품, 낙찰의 약 86%)와 압류·국공유 재산 차량의 공매 결과입니다. 법원 경매는 포함하지 않습니다.
      </p>
      <Suspense fallback={<SearchBody first={first} result={first.result} />}>
        <SearchView first={first} />
      </Suspense>
    </>
  );
}
