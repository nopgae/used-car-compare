"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const MAIN = [["/live", "진행 중 공매"], ["/advice", "입찰 판단"], ["/estimate", "시세 추정"]] as const;
const MORE = [
  ["/", "지난 낙찰 검색"], ["/results", "예상과 실제 낙찰가"], ["/timing", "낙찰까지 기간"], ["/trends", "거래 동향"],
  ["/agent", "에이전트 기록"], ["/docs-search", "문서 검색"], ["/us", "미국 (개발 예정)"],
] as const;

// 지금 보는 화면을 표시한다(비교 화면은 검색에서, 차 한 대 화면은 진행 중 공매에서 들어오므로 그 메뉴에 묶음)
export function Nav() {
  const path = usePathname(), more = useRef<HTMLDetailsElement>(null);
  const here = (href: string) => (href === "/" ? path === "/" || path.startsWith("/compare") : path.startsWith(href) || (href === "/live" && path.startsWith("/car")));
  const current = path === "/" ? undefined : MORE.find(([href]) => here(href))?.[1];
  useEffect(() => {
    const close = (e: Event) => { if (more.current && (e instanceof KeyboardEvent ? e.key === "Escape" : !more.current.contains(e.target as Node))) more.current.open = false; };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  const link = ([href, label]: readonly [string, string]) => <Link key={href} href={href} aria-current={here(href) ? "page" : undefined}>{label}</Link>;
  return (
    <nav aria-label="메뉴">
      {MAIN.map(link)}
      <details key={path} ref={more} className="more">
        <summary className={current ? "here" : undefined}>{current ?? "더 보기"}</summary>
        <div>{MORE.map(link)}</div>
      </details>
    </nav>
  );
}
