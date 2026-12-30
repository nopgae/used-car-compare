import { Suspense } from "react";
import "./advice.css";
import { AdviceView } from "./AdviceView";

export const metadata = { title: "입찰 판단" };

export default function AdvicePage() {
  return (
    <Suspense fallback={<p className="summary">불러오는 중…</p>}>
      <AdviceView />
    </Suspense>
  );
}
