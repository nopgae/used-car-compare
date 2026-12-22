import { LiveView } from "./LiveView";

export const metadata = { title: "진행 중 공매와 예상 낙찰가" };

export default function LivePage() {
  return (
    <>
      <h1>진행 중 공매와 예상 낙찰가</h1>
      <LiveView />
    </>
  );
}
