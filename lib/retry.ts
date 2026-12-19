// 공공 API 호출 재시도. 온비드가 잠깐 'fetch failed'를 내는 일이 있어(12/18 17:27Z 실행) 간격을 넉넉히 둔다:
// 첫 시도 뒤 5초·20초·60초 쉬고 다시, 모두 실패하면 label을 붙여 마지막 오류를 던진다.
export const RETRY_WAITS = [5_000, 20_000, 60_000];

export async function withRetry<T>(
  label: string, work: () => Promise<T>, waits: number[] = RETRY_WAITS,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await work();
    } catch (e) {
      if (i >= waits.length) throw new Error(`${label} 실패(${i + 1}번 시도): ${(e as Error).message}`);
      await sleep(waits[i]);
    }
  }
}
