import { Suspense } from "react";
import { CarView } from "./CarView";

export const metadata = { title: "공매 차량 자세히" };

export default function CarPage() {
  return (
    <Suspense fallback={<p className="summary">불러오는 중…</p>}>
      <CarView />
    </Suspense>
  );
}
