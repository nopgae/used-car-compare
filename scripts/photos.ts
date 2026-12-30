// 진행 중 공매와 낙찰 결과(/results) 카드용 사진: 온비드는 178×134 썸네일과 수 MB짜리 원본만 주므로, 차마다 원본 첫 장을 받아 가로 640px(목록)와 1280px(상세·크게 보기, 진행 중인 차만)로 줄여 둔다. 원본이 더 작으면 늘리지 않는다.
// photos-cache/(Actions 캐시로 실행 사이에 보존)에 없을 때만 받고, 한 번에 최대 MAX_NEW장만 받는다(온비드 부담·실행 시간).
// 결과를 public/photos/로 복사하고 public/data/live.json의 각 회차에 photo·photoL 경로를 적는다. export 다음, next build 전에 실행.
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { LiveFile } from "../lib/data.ts";
import { byCar, isPersonalCar, photoUrl } from "../lib/live.ts";

const CACHE = "photos-cache", OUT = "public/photos", MAX_NEW = Number(process.env.PHOTOS_MAX ?? 150), WIDTH = 640, LARGE = 1280, PARALLEL = 2;
const KEEP_SOLD = 300; // shortcut: 최근 낙찰 300대까지만 줄인 사진을 배포한다(사이트 용량). 더 오래된 것은 온비드 썸네일로 보인다
const live: LiveFile = JSON.parse(await readFile("public/data/live.json", "utf8"));
const keyOf = (id: string) => id.split("~")[0].replace(/[^\w-]/g, "_");
await mkdir(CACHE, { recursive: true });
const cached = new Set(await readdir(CACHE));

// 승용차·SUV부터, 그다음 마감 빠른 순
const cars = byCar(live.listings).filter((c) => c.img).sort((a, b) => Number(isPersonalCar(b)) - Number(isPersonalCar(a)));
const sold = live.scored.filter((r) => r.img).slice(0, KEEP_SOLD); // export가 최근 낙찰 순으로 준다
const wanted = [...cars, ...sold];
const isLive = new Set(cars.map((c) => keyOf(c.id)));
const todo = wanted.filter((c) => !cached.has(`${keyOf(c.id)}.jpg`) || (isLive.has(keyOf(c.id)) && !cached.has(`${keyOf(c.id)}-l.jpg`))).slice(0, MAX_NEW);

// 맥은 sips, Actions(ubuntu)는 ImageMagick
const resize = (src: string, dst: string, max: number) => {
  if (process.platform !== "darwin") return void execFileSync("convert", [`${src.endsWith(".png") ? "png" : "jpg"}:${src}`, "-auto-orient", "-resize", `${max}x>`, "-strip", "-quality", "75", `jpg:${dst}`]);
  const own = Number(/pixelWidth: (\d+)/.exec(execFileSync("sips", ["-g", "pixelWidth", src], { encoding: "utf8" }))?.[1] ?? max); // sips는 작은 사진을 늘린다
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "75", "--resampleWidth", String(Math.min(max, own)), src, "--out", dst], { stdio: "ignore" });
};

let ok = 0, failed = 0;
async function fetchOne(c: (typeof todo)[number]) {
  const key = keyOf(c.id);
  try {
    // 일시 오류 대비 몇 번 더 받아 본다
    let buf = Buffer.alloc(0), ext: "jpg" | "png" | null = null, status = 0;
    for (let attempt = 1; attempt <= 3 && !ext; attempt++) {
      if (attempt > 1) await new Promise((r) => setTimeout(r, 3000 * attempt));
      const res = await fetch(photoUrl(c.img!), { signal: AbortSignal.timeout(60_000) });
      status = res.status;
      buf = Buffer.from(await res.arrayBuffer());
      // 이미지 변환기에 넘기기 전에 JPEG·PNG인지 확인한다
      ext = !res.ok ? null : buf[0] === 0xff && buf[1] === 0xd8 ? "jpg" : buf.subarray(0, 4).toString("hex") === "89504e47" ? "png" : null;
    }
    if (!ext) throw new Error(`HTTP ${status}, 이미지 아님(앞 16바이트 ${buf.subarray(0, 16).toString("hex")})`);
    const tmp = `${CACHE}/${key}.src.${ext}`;
    await writeFile(tmp, buf);
    resize(tmp, `${CACHE}/${key}.jpg`, WIDTH);
    if (isLive.has(key)) resize(tmp, `${CACHE}/${key}-l.jpg`, LARGE);
    await rm(tmp);
    ok++;
  } catch (e) {
    failed++;
    console.warn(`사진 실패 ${key}: ${(e as Error).message}`);
  }
}
for (let i = 0; i < todo.length; i += PARALLEL) await Promise.all(todo.slice(i, i + PARALLEL).map(fetchOne));

// 지금 떠 있는 차와 최근 낙찰된 차의 사진만 남긴다(캐시도 정리)
const liveKeys = new Set([...wanted.map((c) => `${keyOf(c.id)}.jpg`), ...[...isLive].map((k) => `${k}-l.jpg`)]);
for (const f of await readdir(CACHE)) if (!liveKeys.has(f)) await rm(`${CACHE}/${f}`);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const have = new Set(await readdir(CACHE));
for (const f of have) await copyFile(`${CACHE}/${f}`, `${OUT}/${f}`);
for (const l of [...live.listings, ...sold]) if (have.has(`${keyOf(l.id)}.jpg`)) l.photo = `photos/${keyOf(l.id)}.jpg`;
for (const l of live.listings) if (have.has(`${keyOf(l.id)}-l.jpg`)) l.photoL = `photos/${keyOf(l.id)}-l.jpg`;
await writeFile("public/data/live.json", JSON.stringify(live));
console.log(`사진: 새로 받음 ${ok}장, 실패 ${failed}장, 사진 있는 차 ${wanted.filter((c) => have.has(`${keyOf(c.id)}.jpg`)).length}/${wanted.length}대, 큰 사진 ${[...isLive].filter((k) => have.has(`${k}-l.jpg`)).length}/${isLive.size}대`);
