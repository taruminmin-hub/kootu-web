import { useEffect, useRef, useState } from 'react';
import { getThumb, pageSize } from '../lib/pdfjs';
import type { PageRef } from '../types';

/** ページのサムネイル。画面に入ってから描画する */
export default function Thumb({ file, page, width, className = '' }: {
  file: File;
  page: PageRef;
  /** 省略時は親の幅いっぱい */
  width?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const key = `${page.src}:${page.rot}`;
  const [loaded, setLoaded] = useState<{ file: File; key: string; url: string } | null>(null);
  const size = pageSize(file, page);

  useEffect(() => {
    let cancelled = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      getThumb(file, page)
        .then((url) => { if (!cancelled) setLoaded({ file, key, url }); })
        .catch(() => {});
    }, { rootMargin: '300px' });
    observer.observe(ref.current!);
    return () => { cancelled = true; observer.disconnect(); };
    // page は src/rot（= key）が同じなら同じ画像
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, key]);

  const url = loaded?.file === file && loaded.key === key ? loaded.url : null;
  return (
    <div ref={ref} className={`bg-white ${className}`} style={{ width, aspectRatio: `${size.w} / ${size.h}` }}>
      {url && <img src={url} alt="" draggable={false} className="block h-full w-full" />}
    </div>
  );
}
