"use client";
import { useEffect, useState, type FormEvent } from "react";
import { DATA_BASE, decodeBids, type Bid, type BidsFile, type LiveFile, type ModelsFile, type SimilarFile } from "./data";

// 같은 파일을 여러 화면이 쓰므로 한 번만 받는다
const cache = new Map<string, Promise<unknown>>();
function load<T>(name: string): Promise<T> {
  if (!cache.has(name)) {
    cache.set(name, fetch(`${DATA_BASE}/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`${name}.json ${r.status}`);
      return r.json();
    }).catch((e) => { cache.delete(name); throw e; })); // 실패는 기억하지 않는다: 다른 화면에 갔다 오면 다시 받는다
  }
  return cache.get(name) as Promise<T>;
}
let bidsPromise: Promise<Bid[]> | undefined;
// 낙찰 전체(압축해도 약 2MB). 필요한 화면에서만 부르고, 검색 칸을 누르면 미리 받기 시작한다.
export const loadBids = () => (bidsPromise ??= load<BidsFile>("bids").then(decodeBids).catch((e) => { bidsPromise = undefined; throw e; }));

function useLoad<T>(fn: () => Promise<T>, enabled = true): { data?: T; error?: string } {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    if (enabled) fn().then((data) => setState({ data }), (e: Error) => setState({ error: e.message }));
  }, [fn, enabled]);
  return state;
}

export const useBids = (enabled = true) => useLoad(loadBids, enabled);
const loadModels = () => load<ModelsFile>("models");
export const useModels = () => useLoad(loadModels);
const loadLive = () => load<LiveFile>("live");
export const useLive = (enabled = true) => useLoad(loadLive, enabled);

const loadSimilar = () => load<SimilarFile>("similar");
export const useSimilar = () => useLoad(loadSimilar);

// GET 폼을 새로고침 없이 처리할 때: 채운 칸만 쿼리 문자열로. 새로고침하면 받아 둔 데이터를 다시 받고 다시 풀어야 한다.
export function formQuery(e: FormEvent<HTMLFormElement>): string {
  e.preventDefault();
  return new URLSearchParams([...new FormData(e.currentTarget)].filter(([, v]) => v !== "").map(([k, v]) => [k, String(v)])).toString();
}
