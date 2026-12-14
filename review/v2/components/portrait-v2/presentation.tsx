import type { ReactNode } from 'react';
import { styleIds, type Stage, type StyleId, type Theme, type V2Style } from '@/lib/portrait-v2/contract';
import { GallerySample } from './gallery-sample';
import gallery from '@/lib/portrait-v2/portrait-gallery.json';
import './portrait-v2.css';

const home = '/experience-v2';
type ProgressStep = Stage | 'result';
const steps: { key: ProgressStep; label: string }[] = [
  { key: 'style', label: '选风格' }, { key: 'upload', label: '上传照片' },
  { key: 'creation', label: '确认生成' }, { key: 'result', label: '下载作品' },
];

export function Frame({ theme, children, step, design, demo, pilot, works, publicLanding, guest, admin, localInvitePreview }: { theme: Theme; children: ReactNode; step?: ProgressStep; design: boolean; demo: boolean; pilot?: boolean; works?: boolean; publicLanding?: boolean; guest?: boolean; admin?: boolean; localInvitePreview?: boolean }) {
  const brandHref = admin ? '/experience-v2/admin' : publicLanding || guest || pilot ? '/' : design ? home + '/design/' + theme : home;
  return <div className={publicLanding ? "bx2 bx2-editorial" : "bx2"} data-theme={theme}>
    <a className="bx2-skip" href="#bx2-main">跳至主要内容</a>
    {localInvitePreview && <p className="bx2-ribbon">仅供本机测试 · 正式站无法使用这里发出的邀请码</p>}
    {(design || demo) && <div className="bx2-ribbon">{design ? '设计预览 · 仅展示交互，不连接生成服务' : '本地体验 · 合成测试，不会真实生成或扣费'}</div>}
    <header className="bx2-mast bx2-wrap">
      <a className="bx2-brand" href={brandHref} aria-label="本相肖像工作室首页" translate="no"><span className="bx2-mark" aria-hidden="true">本相</span><span>肖像工作室</span></a>
      {publicLanding ? <nav aria-label="工作室导航"><a className="bx2-nav" href="/experience-v2/invite">登录</a></nav>
        : guest ? <nav aria-label="工作室导航"><a className="bx2-nav" href="/#new-samples">看样片</a></nav>
        : !design && !admin && <nav aria-label="工作室导航"><a className="bx2-nav" href={works ? home : home + '/works'}>{works ? '开始创作' : '我的作品'}</a>{pilot && <a className="bx2-nav bx2-pilot-account" href="/experience-v2/invite">我的账号</a>}</nav>}
      {design && <span className="bx2-track">{theme === 'studio' ? '影棚精选' : '作品选样'}</span>}
    </header>
    <main className="bx2-wrap bx2-main" id="bx2-main" tabIndex={-1}>
      {step && step !== 'home' && <ol className="bx2-steps" aria-label="创作进度">
        {steps.map(({ key, label }, index) => <li key={key} aria-current={step === key ? 'step' : undefined}>
          <span aria-hidden="true">{index + 1}</span>{label}
        </li>)}
      </ol>}
      {children}
    </main>
    <footer className="bx2-wrap bx2-footer"><span>本相 / 肖像工作室</span><a href="/privacy">照片与隐私</a></footer>
  </div>;
}

export function Portrait({ style, priority = false, decorative = false }: { style: V2Style; priority?: boolean; decorative?: boolean }) {
  return <img src={style.image} alt={decorative ? '' : style.name + '风格示范'} width={1344} height={1792} loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : undefined} />;
}

export function PortraitGallery({ publicLanding = false, styles = [] }: { publicLanding?: boolean; styles?: V2Style[] } = {}) {
  const references = gallery.filter(sample => !styles.some(style => style.image === sample.path)).map(sample => ({...sample, href:''}));
  const samples = publicLanding ? [...styles.map(style => ({
    path: style.image, title: style.name, group: style.audience === 'male' ? '男' : '女',
    href: '/experience-v2?style=' + style.id,
  })), ...references] : references;
  return <section className={publicLanding ? "bx2-index bx2-gallery bx2-public-gallery" : "bx2-index bx2-gallery"} id="new-samples" aria-labelledby="bx2-gallery-title">
    <h2 id="bx2-gallery-title">{publicLanding ? '职场肖像样片' : '新增肖像样片'}</h2>
    <p className="bx2-caption">{publicLanding
      ? styles.length + ' 款可拍，另有 ' + references.length + ' 张仅供欣赏。点照片看大图。'
      : '这些样片供参考。开始创作可从下方六款风格中选择。'}</p>
    {publicLanding && <nav className="bx2-gallery-jump" aria-label="样片分类">
      <a href="#portrait-gallery-men">男士肖像</a><a href="#portrait-gallery-women">女士肖像</a>
    </nav>}
    {['男', '女'].map((group) => <div key={group} className="bx2-gallery-group"
      id={publicLanding ? (group === '男' ? 'portrait-gallery-men' : 'portrait-gallery-women') : undefined}>
      <h3>{group}士肖像</h3>
      <div className="bx2-index-grid">{samples.filter((sample) => sample.group === group).map((sample) => <figure key={sample.path}>
        {publicLanding ? <GallerySample href={sample.href} path={sample.path} title={sample.title} /> : <>
          <img src={sample.path} alt={sample.title + '肖像示范'} width={1344} height={1792} loading="lazy" />
          <figcaption>{sample.title}</figcaption>
        </>}
      </figure>)}</div>
    </div>)}
  </section>;
}

export function Home({ theme, styles, choose }: { theme: Theme; styles: readonly V2Style[]; choose: (id?: StyleId) => void }) {
  const featured = (['F02', 'M03', 'F04'] as const).flatMap((id) => styles.filter((item) => item.id === id));
  return theme === 'studio' ? <>
    <section className="bx2-hero">
      <div className="bx2-hero-photos" aria-label="本相精选风格示范">
        {featured.map((style, index) => <figure key={style.id} className={index === 0 ? 'bx2-lead-photo' : undefined}>
          <Portrait style={style} priority={index === 0} /><figcaption>{style.name}</figcaption>
        </figure>)}
      </div>
      <div className="bx2-hero-copy">
        <p className="bx2-overline">本相精选样片</p>
        <h1>一张得体的肖像，<br />还是你自己。</h1>
        <p className="bx2-intro">从喜欢的摄影风格开始。用一张正面照片，创作一张适合你的职业肖像。</p>
        <div className="bx2-hero-actions">
          <button className="bx2-primary" type="button" onClick={() => choose()}>选一个风格</button>
          <a className="bx2-nav" href="#new-samples">看新增样片</a>
        </div>
        <p className="bx2-caption">样片为风格示范。每次创作一张。</p>
      </div>
    </section>
    <PortraitGallery />
    <section className="bx2-index" aria-labelledby="bx2-index-title">
      <h2 id="bx2-index-title">六款摄影风格</h2>
      <div className="bx2-index-grid">{styles.map((style) => <button key={style.id} type="button" onClick={() => choose(style.id)}>
        <Portrait style={style} decorative /><span>{style.name}</span>
      </button>)}</div>
    </section>
  </> : <section className="bx2-contact">
    <div className="bx2-contact-head"><div><p className="bx2-overline">本相作品选样</p><h1>找到你想呈现的样子</h1><p className="bx2-intro">六种摄影风格。选一款，再上传一张正面照片。</p></div><button className="bx2-primary" type="button" onClick={() => choose()}>开始选风格</button></div>
    <div className="bx2-contact-grid">{styles.map((style, index) => <button key={style.id} type="button" onClick={() => choose(style.id)}>
      <Portrait style={style} priority={index === 0} decorative /><span><strong>{style.name}</strong><small>风格示范</small></span>
    </button>)}</div>
  </section>;
}

export function ordinaryStyleLabel(styles: readonly V2Style[], id: string) {
  return styles.find((style) => style.id === id)?.name ?? (styleIds.some((style) => style === id) ? '本相风格' : '历史作品');
}

export function StyleChoice({ styles, selected, onSelect }: { styles: readonly V2Style[]; selected: StyleId | null; onSelect: (value: StyleId) => void }) {
  return <div className="bx2-choice-grid">
    {styles.map((style) => <label className="bx2-choice" key={style.id}>
      <input type="radio" name="v2-style" value={style.id} checked={selected === style.id} onChange={() => onSelect(style.id)} />
      <span className="bx2-choice-body"><Portrait style={style} decorative /><span className="bx2-choice-text">
        <strong>{style.name}</strong><small>{style.description}</small>
        {selected === style.id && <span className="bx2-chosen" aria-hidden="true">已选</span>}
      </span></span>
    </label>)}
  </div>;
}

export function StageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="bx2-stage-title"><h1 tabIndex={-1} id="bx2-step-title">{title}</h1>{children && <p className="bx2-intro">{children}</p>}</div>;
}
