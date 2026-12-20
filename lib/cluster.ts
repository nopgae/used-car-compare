// 비슷한 차 묶기: 표준화한 특징으로 k-평균 군집, 실루엣 점수로 k를 고른다. 외부 라이브러리 없음.

export type Scaler = { mean: number[]; sd: number[] };

// 열마다 평균 0, 표준편차 1로 맞출 값을 구한다(단위가 다른 차령·주행거리·가격을 같은 저울에 올리려고).
export function fitScaler(X: number[][]): Scaler {
  const k = X[0].length, n = X.length;
  const mean = Array.from({ length: k }, (_, j) => X.reduce((s, r) => s + r[j], 0) / n);
  const sd = mean.map((m, j) => Math.sqrt(X.reduce((s, r) => s + (r[j] - m) ** 2, 0) / n) || 1);
  return { mean, sd };
}
export const scale = (s: Scaler, x: number[]) => x.map((v, j) => (v - s.mean[j]) / s.sd[j]);

const dist2 = (a: number[], b: number[]) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);
export const nearest = (centers: number[][], x: number[]) =>
  centers.reduce((best, c, i) => (dist2(x, c) < dist2(x, centers[best]) ? i : best), 0);

// 시드가 같으면 같은 결과가 나오도록 간단한 난수 생성기(mulberry32)를 쓴다.
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// k-평균: k-means++로 첫 중심을 서로 멀리 뽑고, "가장 가까운 중심에 배정 → 중심을 평균으로 옮김"을 배정이 안 바뀔 때까지 반복.
export function kmeans(X: number[][], k: number, seed = 1, maxIter = 100): { centers: number[][]; labels: number[] } {
  const rand = rng(seed);
  const centers = [X[Math.floor(rand() * X.length)]];
  while (centers.length < k) {
    const d = X.map((x) => Math.min(...centers.map((c) => dist2(x, c))));
    let r = rand() * d.reduce((s, v) => s + v, 0), i = 0;
    while ((r -= d[i]) > 0 && i < X.length - 1) i++;
    centers.push(X[i]);
  }
  let labels = X.map((x) => nearest(centers, x));
  for (let it = 0; it < maxIter; it++) {
    for (let c = 0; c < k; c++) {
      const members = X.filter((_, i) => labels[i] === c);
      if (members.length) centers[c] = members[0].map((_, j) => members.reduce((s, m) => s + m[j], 0) / members.length);
    }
    const next = X.map((x) => nearest(centers, x));
    const changed = next.some((l, i) => l !== labels[i]);
    labels = next;
    if (!changed) break;
  }
  return { centers, labels };
}

// 실루엣: 점마다 (가장 가까운 다른 군집까지 평균 거리 − 자기 군집 안 평균 거리) ÷ 둘 중 큰 값의 평균.
// 1에 가까우면 군집이 잘 갈림, 0 근처면 경계가 흐림. n²이라 표본으로 계산한다.
export function silhouette(X: number[][], labels: number[]): number {
  const k = Math.max(...labels) + 1;
  let total = 0, counted = 0;
  for (let i = 0; i < X.length; i++) {
    const sum = new Array(k).fill(0), cnt = new Array(k).fill(0);
    for (let j = 0; j < X.length; j++) {
      if (i === j) continue;
      sum[labels[j]] += Math.sqrt(dist2(X[i], X[j]));
      cnt[labels[j]]++;
    }
    if (!cnt[labels[i]]) continue; // 혼자인 군집은 정의되지 않아 뺀다
    const a = sum[labels[i]] / cnt[labels[i]];
    const b = Math.min(...sum.map((s, c) => (c === labels[i] || !cnt[c] ? Infinity : s / cnt[c])));
    total += (b - a) / Math.max(a, b);
    counted++;
  }
  return total / counted;
}

// 차 한 대의 군집 좌표: 차령·log(주행거리)·log(추정 시세)는 표준화, 차종은 0/1(목록에 없는 차종은 모두 0).
// 차종을 표준화하지 않으므로 차종이 다르면 표준편차 약 1.4만큼 떨어진 것으로 본다. scripts/cluster.ts와 /estimate가 같이 쓴다.
export const clusterNumeric = (age: number, km: number, estimate: number) => [age, Math.log(Math.max(km, 1_000)), Math.log(estimate)];
export const clusterX = (s: Scaler, categories: string[], age: number, km: number, estimate: number, category: string | null) =>
  [...scale(s, clusterNumeric(age, km, estimate)), ...categories.map((c) => (category === c ? 1 : 0))];

// 입력 차가 가장 가까운 묶음(scripts/cluster.ts가 만든 data/clusters.json 기준, /estimate와 MCP가 같이 씀)
export type ClusterLookup<C> = { scaler: Scaler; categories: string[]; centers: number[][]; clusters: C[]; groupCategory: Record<string, string> };
export const clusterOf = <C>(f: ClusterLookup<C>, group: string, age: number, km: number, estimate: number) =>
  f.clusters[nearest(f.centers, clusterX(f.scaler, f.categories, age, km, estimate, f.groupCategory[group] ?? null))];
