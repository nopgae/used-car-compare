"use client";
import { useRef, useState } from "react";
import { photoUrl, thumbSn } from "../lib/live";

// 온비드 원본 사진 크게 보기: const [open, dialog] = useLightbox() 뒤 {dialog}를 한 번 그린다
export function useLightbox() {
  const [photos, setPhotos] = useState<{ title: string; thumb: string } | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const open = (title: string, thumb: string) => { setPhotos({ title, thumb }); ref.current?.showModal(); };
  const dialog = (
    <dialog ref={ref} className="lightbox" onClose={() => setPhotos(null)} onClick={(e) => e.target === ref.current && ref.current.close()}>
      {photos && (
        <>
          <div className="lightbox-bar">
            <strong>{photos.title}</strong>
            <span>온비드 원본 사진(장당 수 MB라 조금 걸립니다)</span>
            <button className="secondary" onClick={() => ref.current?.close()}>닫기</button>
          </div>
          {/* 사진 장수를 API가 알려 주지 않아 썸네일 첨부부터 1~6번을 불러 보고 없거나 사진이 아닌 것(서류 PDF 등)은 숨긴다 */}
          {[...new Set([thumbSn(photos.thumb), 1, 2, 3, 4, 5, 6])].map((n) => (
            <img key={n} src={photoUrl(photos.thumb, n)} alt={`${photos.title} 사진 ${n}`} loading="lazy"
              onError={(e) => { e.currentTarget.style.display = "none"; }} />
          ))}
        </>
      )}
    </dialog>
  );
  return [open, dialog] as const;
}

export function CarPhoto({ title, img, photo, onOpen }: { title: string; img: string | null; photo?: string; onOpen: (title: string, thumb: string) => void }) {
  const [failed, setFailed] = useState(false);
  if (!img || failed) return <div className="noimg">{img ? "사진을 불러오지 못했습니다" : "사진 없음"}</div>;
  return (
    <button className="photo" aria-label={`${title} 원본 사진 크게 보기`} onClick={() => onOpen(title, img)}>
      <img src={photo ? `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/${photo}` : img} alt={`${title} 사진`} loading="lazy" onError={() => setFailed(true)} />
      <span>크게 보기</span>
    </button>
  );
}
