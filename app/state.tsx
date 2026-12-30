"use client";
// 여러 화면이 같이 쓰는 '불러오는 중'과 '실패'. 자리를 미리 잡아 두어 자료가 오면 바닥글이 튀지 않게 한다
export const Loading = ({ what = "자료를" }: { what?: string }) => <p className="summary loading" role="status">{what} 불러오는 중…</p>;
export const LoadError = ({ error }: { error: string }) => (
  <div className="load-error" role="alert">
    <p><strong>자료를 불러오지 못했습니다.</strong> 인터넷 연결을 확인하고 다시 시도하세요.</p>
    <button className="secondary" onClick={() => location.reload()}>다시 시도</button>
    <p className="summary">오류: {error}</p>
  </div>
);
