'use client';

import { useInteractive } from './use-interactive';

import { useState } from 'react';
import type { V2Style } from '@/lib/portrait-v2/contract';
import gallery from '@/lib/portrait-v2/portrait-gallery.json';
import { Frame, Portrait } from './presentation';
import { GallerySample } from './gallery-sample';

const order = ['F02','M03','F01','M02','F04','M01'];
const filters = [['all','全部'],['female','女士'],['male','男士']] as const;
const shoot = (style: V2Style) => '/experience-v2?style=' + style.id;

export default function InviteLanding({ styles, signedIn }: { styles: V2Style[]; signedIn: boolean }) {
  const interactive = useInteractive();
  const [selected, select] = useState<string>();
  const [filter, setFilter] = useState('all');
  const featured = order.flatMap(id => styles.filter(s => s.id === id));
  const covers = featured.length ? featured : styles.slice(0,6);
  const active = covers.find(s => s.id === selected) ?? covers[0];
  const references = gallery.filter(sample => !styles.some(s => s.image === sample.path));

  return <Frame theme="studio" design={false} demo={false} publicLanding pilot={signedIn}>
    {active ? <>
      <section className="bx2-shoot" aria-label="精选肖像">
        <div className="bx2-pitch">
          <p className="bx2-kicker" lang="en">BENXIANG &nbsp; / &nbsp; PORTRAIT STUDIO</p>
          <h1>你的下一张<br />职业肖像<span>。</span></h1>
          <p>选一款喜欢的风格，上传一张正面照。<br />{signedIn ? '生成的高清原图可在「我的作品」下载。' : '凭邀请码免费试拍，下载高清原图。'}</p>
        </div>
        <div className="bx2-invite-covers">
          <figure>
            <a href={shoot(active)} aria-label={'选择' + active.name}><Portrait style={active} priority /></a>
            <figcaption aria-live="polite">{active.name}</figcaption>
          </figure>
          <div className="bx2-film" role="group" aria-label="切换样片">
            {covers.map(s => <button disabled={!interactive} key={s.id} aria-pressed={s.id === active.id} aria-label={s.name}
              onClick={() => select(s.id)}><Portrait style={s} decorative /></button>)}
          </div>
        </div>
        <div className="bx2-shoot-actions">
          <a className="bx2-primary" href={shoot(active)}>拍同款<span aria-hidden="true">→</span></a>
          <a className="bx2-nav" href="#new-samples">看全部样片</a>
        </div>
      </section>
      <section id="new-samples" className="bx2-gallery bx2-public-gallery">
        <div className="bx2-shelf">
          <h2>可拍风格</h2>
          <nav aria-label="样片分类">{filters.map(([key,label]) =>
            (key === 'all' || styles.some(s => s.audience === key)) &&
            <button disabled={!interactive} key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}</nav>
        </div>
        <div className="bx2-index-grid">
          {styles.filter(s => filter === 'all' || s.audience === filter).map(s =>
            <figure key={s.id}><GallerySample href={shoot(s)} path={s.image} title={s.name} /></figure>)}
        </div>
        {references.length > 0 && <>
          <div className="bx2-shelf"><h2>工作室作品</h2><p>仅供欣赏 · 点击放大</p></div>
          <div className="bx2-index-grid bx2-prints">
            {references.map(s => <figure key={s.path}><GallerySample href="" path={s.path} title={s.title} /></figure>)}
          </div>
        </>}
      </section>
    </> : <section id="new-samples"><h1>样片正在更新</h1><p>暂时无法开始新创作，已保存的作品仍可下载。</p></section>}
    <div className="bx2-invite-cta"><a className="bx2-nav" href="/experience-v2/works">查看我的作品</a>
      {active && <a className="bx2-secondary" href="#new-samples">返回选款 ↑</a>}</div>
  </Frame>;
}
