"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/", "🇰🇷 한국 (온비드)"], ["/live", "진행 중 공매"], ["/advice", "입찰 판단"], ["/results", "낙찰 결과"], ["/estimate", "시세 추정"],
  ["/timing", "낙찰까지 기간"], ["/trends", "거래 동향"], ["/agent", "에이전트 기록"], ["/docs-search", "문서 검색"], ["/us", "🇺🇸 미국 (개발 예정)"],
] as const;

// 지금 보는 화면을 표시한다(비교 화면은 검색에서, 차 한 대 화면은 진행 중 공매에서 들어오므로 그 메뉴에 묶음)
export function Nav() {
  const path = usePathname();
  const here = (href: string) => (href === "/" ? path === "/" || path.startsWith("/compare") : path.startsWith(href) || (href === "/live" && path.startsWith("/car")));
  return (
    <nav>
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} aria-current={here(href) ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}
