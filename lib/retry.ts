// 공공 API 호출 재시도. 온비드가 잠깐 'fetch failed'를 내는 일이 있어(12/18 17:27Z 실행) 간격을 넉넉히 둔다:
// 첫 시도 뒤 5초·20초·60초 쉬고 다시, 모두 실패하면 label을 붙여 마지막 오류를 던진다.
export const RETRY_WAITS = [5_000, 20_000, 60_000];

// fetch는 연결 오류를 'fetch failed' 한 마디로만 내고 진짜 이유(UND_ERR_CONNECT_TIMEOUT, ENOTFOUND, ECONNRESET 등)는 cause에 둔다.
// 12/18·12/20 실패는 시도마다 약 10.6초였다. 닿지 않는 주소로 fetch하면 똑같이 10.6초에 UND_ERR_CONNECT_TIMEOUT이라 연결 단계 실패로 보이지만,
// 그때 cause를 안 남겨 확정은 못 했다. 다음 실패부터는 메시지에 남는다.
const why = (e: unknown) => {
  const c = (e as Error).cause as { code?: string; message?: string } | undefined;
  return c ? `${(e as Error).message} (${[c.code, c.message].filter(Boolean).join(": ")})` : (e as Error).message;
};

export async function withRetry<T>(
  label: string, work: () => Promise<T>, waits: number[] = RETRY_WAITS,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await work();
    } catch (e) {
      if (i >= waits.length) throw new Error(`${label} 실패(${i + 1}번 시도): ${why(e)}`);
      await sleep(waits[i]);
    }
  }
}
