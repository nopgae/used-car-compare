"use client";
import { useEffect, useRef, useState } from "react";
import { photoUrl, thumbSn } from "../lib/live";
import "./photo.css";

// photo 640px, photoL 1280px: scripts/photos.ts가 온비드 원본을 줄여 둔 것. img는 온비드 썸네일(178×134) 주소
type Car = { img: string | null; photo?: string; photoL?: string; url?: string };
type Open = (title: string, car: Car) => void;
const ours = (path?: string) => path && `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/${path}`;
const NoticeLink = ({ url }: { url?: string }) => (url ? <a href={url} target="_blank" rel="noopener noreferrer">온비드에서 큰 사진 보기 ↗</a> : null);

// 작은 것을 먼저 보여 주고, 큰 것을 다 받으면 그 자리에서 바꾼다. 큰 것을 못 받거나 더 작으면 그대로 둔다
function useSharper(first: string | null, best?: string | null) {
  const [src, setSrc] = useState(first);
  useEffect(() => {
    if (!first || !best || best === first) return;
    const small = new Image(), big = new Image();
    let live = true;
    const pick = () => { if (live && big.naturalWidth > small.naturalWidth) setSrc(best); };
    small.onload = small.onerror = () => { big.onload = pick; big.src = best; };
    small.src = first;
    return () => { live = false; };
  }, [first, best]);
  return [src, setSrc] as const;
}

// 온비드 원본 사진 크게 보기: const [open, dialog] = useLightbox() 뒤 {dialog}를 한 번 그린다
export function useLightbox() {
  const [shown, setShown] = useState<{ title: string; car: Car } | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const open: Open = (title, car) => { setShown({ title, car }); ref.current?.showModal(); };
  const dialog = (
    <dialog ref={ref} className="lightbox" onClose={() => setShown(null)} onClick={(e) => e.target === ref.current && ref.current.close()}>
      {shown?.car.img && (
        <>
          <div className="lightbox-bar">
            <strong>{shown.title}</strong>
            <span>온비드 원본 사진(장당 수 MB라 조금 걸립니다)</span>
            <button className="secondary" onClick={() => ref.current?.close()}>닫기</button>
          </div>
          <Originals title={shown.title} car={shown.car} thumb={shown.car.img} />
        </>
      )}
    </dialog>
  );
  return [open, dialog] as const;
}

// 사진 장수를 API가 알려 주지 않아 썸네일 첨부부터 1~6번을 불러 보고 없거나 사진이 아닌 것(서류 PDF 등)은 숨긴다
function Originals({ title, car, thumb }: { title: string; car: Car; thumb: string }) {
  const first = thumbSn(thumb), numbers = [...new Set([first, 1, 2, 3, 4, 5, 6])];
  const [gone, setGone] = useState<number[]>([]);
  const [src] = useSharper(ours(car.photoL ?? car.photo) ?? photoUrl(thumb), photoUrl(thumb));
  return (
    <>
      {numbers.filter((n) => !gone.includes(n)).map((n) => (
        <img key={n} src={n === first ? src ?? undefined : photoUrl(thumb, n)} alt={`${title} 사진 ${n}`} loading="lazy"
          onLoad={(e) => { e.currentTarget.style.maxWidth = `${e.currentTarget.naturalWidth}px`; }} // 작은 원본을 늘려 흐리게 보이지 않게
          onError={() => setGone((g) => [...g, n])} />
      ))}
      {gone.length === numbers.length && <p className="lightbox-none">사진을 불러오지 못했습니다. <NoticeLink url={car.url} /></p>}
    </>
  );
}

// 목록은 640px, big(상세·입찰 판단)은 1280px. 줄여 둔 큰 사진이 아직 없으면 big은 온비드 원본을, 목록은 썸네일을 늘리지 않고 보여 준다
export function CarPhoto({ title, car, big = false, onOpen }: { title: string; car: Car; big?: boolean; onOpen: Open }) {
  const { img } = car;
  const [src, setSrc] = useSharper(ours(car.photo) ?? img, big && img ? ours(car.photoL) ?? photoUrl(img) : null);
  const [small, setSmall] = useState(false);
  if (!img || !src) return <div className="noimg"><span>{img ? "사진을 불러오지 못했습니다" : "공고에 사진 없음"}</span>{img && <NoticeLink url={car.url} />}</div>;
  return (
    <button className="photo" aria-label={`${title} 원본 사진 크게 보기`} onClick={() => onOpen(title, car)}>
      <img src={src} alt={`${title} 사진`} loading="lazy" className={small ? "small" : undefined}
        onLoad={(e) => setSmall(e.currentTarget.naturalWidth < e.currentTarget.clientWidth)}
        onError={() => setSrc(src === img ? null : img)} />
      <span>크게 보기</span>
    </button>
  );
}
