'use client';

import { useInteractive } from './use-interactive';

import { useRef } from 'react';

export function GallerySample({ path, title, href }: { href: string; path: string; title: string }) {
  const interactive = useInteractive();
  const preview = useRef<HTMLDialogElement>(null);

  return <>
    <button disabled={!interactive} type="button" className="bx2-gallery-open" aria-label={'放大看' + title}
      onClick={() => preview.current?.showModal()}>
      <img src={path} alt={title + '肖像示范'} width={1344} height={1792} loading="lazy" />
      <span>{title}</span>
    </button>
    {href ? <a href={href} className="bx2-match" aria-label={'拍同款 ' + title}>拍同款</a> : <span className="bx2-caption">仅供欣赏</span>}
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
        {href ? <a className="bx2-primary" href={href}>我要拍同款</a> : <p>这张样片暂未开放拍摄。</p>}
      </div>
    </dialog>
  </>;
}
