// 정적 사이트가 읽는 JSON의 모양. scripts/export.ts가 만들고 브라우저 쪽 화면이 읽는다.
import type { CarDetail } from "./detail.ts";

// 낙찰 한 건. JSON 용량을 줄이려고 배열로 내보내고(BID_COLS 순서) 읽을 때 객체로 바꾼다.
export const BID_COLS = [
  "id", "opened", "name", "category", "maker", "model", "group", "special", "year", "km", "cc", "fuel",
  "property", "appraisal", "minBid", "price", "bidders", "round",
] as const;

export type Bid = {
  id: string; opened: string; name: string; category: string | null; maker: string | null; model: string | null;
  group: string | null; special: boolean; year: number | null; km: number | null; cc: number | null; fuel: string | null;
  property: string | null; appraisal: number | null; minBid: number | null; price: number; bidders: number | null; round: string | null;
};

export type BidsFile = { generatedAt: string; cols: typeof BID_COLS; rows: unknown[][] };

export function decodeBids(file: BidsFile): Bid[] {
  const { cols } = file;
  return file.rows.map((r) => {
    const b: Record<string, unknown> = {};
    for (let i = 0; i < cols.length; i++) b[cols[i]] = r[i];
    b.special = b.special === 1;
    return b as Bid;
  });
}

export type GroupModel = { group: string; n: number; coef: number[]; sd: number; years?: number[] }; // years: 학습한 낙찰에 있는 연식(작은 것부터). scripts/export.ts가 붙인다
export type ModelsFile = { generatedAt: string; groups: GroupModel[] };

export type Listing = {
  id: string; name: string; category: string | null; group: string | null; special: boolean; year: number | null; km: number | null;
  region: string | null; org: string | null; property: string | null; appraisal: number | null; minBid: number | null;
  failedRounds: number | null; bidEnd: string | null; bidStart?: string | null; predicted: number | null; low: number | null; high: number | null; img: string | null;
  fuel?: string | null; // 2026-12-30 전에 내보낸 파일에는 없다
  url?: string; // 온비드 물건 상세. 2026-12-28 전에 수집한 것에는 없다
  scrap?: true; // 폐차 조건 매각이라 예상가를 내지 않은 차
  unseen?: string; // 낙찰 기록에 없는 연식이라 예상가를 내지 않은 까닭(lib/estimate.ts yearCheck)
  regrouped?: true; // 예측한 뒤 계열이 다른 것으로 고쳐져 예상가가 무효인 차
  photo?: string; photoL?: string; // scripts/photos.ts가 붙이는 줄인 사진 경로(사이트 기준). 640px, 1280px
};

// 예측했던 물건이 마감·낙찰된 뒤의 채점 한 줄
export type Scored = {
  id: string; name: string; group: string; opened: string; predicted: number; low: number; high: number; actual: number; predictedAt: string;
  category: string | null; special: boolean; year: number | null; km: number | null; region: string | null; property: string | null; minBid: number | null;
  img: string | null; photo?: string; // Listing과 같음(photos.ts가 최근 낙찰만 photo를 붙임)
  shadow?: number; // 도전자 모델이 같은 때 남긴 예측(lib/pooled.ts)
};

// scrapSold: 마감 전에 폐차 조건을 알아 예상가를 내지 않았고 그 뒤 낙찰된 회차 수(scored에 없음)
// details: 물건관리번호 → 공고 글. 아직 못 받은 차는 없다
export type LiveFile = { generatedAt: string; listings: Listing[]; details?: Record<string, CarDetail>; scored: Scored[]; scrapSold?: number; runs: { job: string; at: string; calls: number; rows: number; error: string | null }[] };

// 진행 중인 차마다 비슷한 지난 낙찰(물건관리번호 → 최근 순). 낙찰 전체(압축 약 2MB)를 받지 않고 차 한 대 화면을 열기 위한 파일
export type SimilarFile = Record<string, Pick<Bid, "id" | "opened" | "name" | "year" | "km" | "price">[]>;

export const DATA_BASE = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/data`;
