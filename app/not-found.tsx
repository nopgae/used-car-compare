import Link from "next/link";

export const metadata = { title: "없는 주소" };

export default function NotFound() {
  return (
    <>
      <h1>없는 주소입니다</h1>
      <p>주소가 바뀌었거나 잘못 적혔을 수 있습니다.</p>
      <p><Link href="/live">진행 중 공매 보기</Link> · <Link href="/advice">입찰 판단</Link> · <Link href="/">지난 낙찰 검색</Link></p>
    </>
  );
}
