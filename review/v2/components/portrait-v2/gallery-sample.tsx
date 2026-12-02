'use client';

import { useRef } from 'react';

export function GallerySample({ path, title }: { path: string; title: string }) {
  const preview = useRef<HTMLDialogElement>(null);

  return <>
    <button type="button" className="bx2-gallery-open" aria-label={'放大看' + title}
      onClick={() => preview.current?.showModal()}>
      <img src={path} alt={title + '肖像示范'} width={1344} height={1792} loading="lazy" />
      <span>{title}</span>
    </button>
    <dialog ref={preview} className="bx2-gallery-preview" aria-label={title}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="bx2-preview-inner">
        <div className="bx2-preview-bar">
          <strong>{title}</strong>
          <form method="dialog"><button className="bx2-quiet" type="submit">关闭</button></form>
        </div>
        <img src={path} alt={title + '肖像示范大图'} width={1344} height={1792} loading="lazy" />
      </div>
    </dialog>
  </>;
}
