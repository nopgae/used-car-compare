import { describe, expect, it } from "vitest";
import { fitScaler, kmeans, nearest, rng, scale, silhouette } from "./cluster.ts";

// 서로 멀리 떨어진 세 덩어리
const blobs = (() => {
  const r = rng(7), X: number[][] = [], truth: number[] = [];
  [[0, 0], [10, 0], [0, 10]].forEach(([cx, cy], c) => {
    for (let i = 0; i < 30; i++) { X.push([cx + r() - 0.5, cy + r() - 0.5]); truth.push(c); }
  });
  return { X, truth };
})();

describe("scaler", () => {
  it("열마다 평균 0·표준편차 1, 상수 열은 그대로 나눔 1", () => {
    const s = fitScaler([[1, 5], [3, 5]]);
    expect(s).toEqual({ mean: [2, 5], sd: [1, 1] });
    expect(scale(s, [3, 5])).toEqual([1, 0]);
  });
});

describe("kmeans", () => {
  it("덩어리 셋을 그대로 찾고, 같은 시드면 같은 결과", () => {
    const { labels, centers } = kmeans(blobs.X, 3, 1);
    for (let c = 0; c < 3; c++) expect(new Set(labels.filter((_, i) => blobs.truth[i] === c)).size).toBe(1);
    expect(new Set(labels).size).toBe(3);
    expect(kmeans(blobs.X, 3, 1).labels).toEqual(labels);
    expect(nearest(centers, [10, 0.2])).toBe(labels[30]);
  });
});

describe("silhouette", () => {
  it("맞는 k에서 1에 가깝고, 덩어리를 억지로 쪼개면 낮아진다", () => {
    const s3 = silhouette(blobs.X, kmeans(blobs.X, 3, 1).labels);
    const s6 = silhouette(blobs.X, kmeans(blobs.X, 6, 1).labels);
    expect(s3).toBeGreaterThan(0.9);
    expect(s6).toBeLessThan(s3);
  });
});
