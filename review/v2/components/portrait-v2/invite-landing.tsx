import type { V2Style } from '@/lib/portrait-v2/contract';
import { Frame, Portrait, PortraitGallery } from './presentation';

export default function InviteLanding({ styles }: { styles: V2Style[] }) {
  const covers = ['M14','03A'].map((id,index) =>
    styles.find(style => style.id === id) ?? styles.find(style => style.audience === (index ? 'female' : 'male')));
  return <Frame theme="studio" design={false} demo={false} publicLanding>
    <section className="bx2-invite-hero" aria-labelledby="bx2-invite-title">
      <div className="bx2-invite-covers">
        {covers.map(style => style && <figure key={style.id}>
          <a href={'/experience-v2?style=' + style.id} aria-label={'拍同款 ' + style.name}>
            <Portrait style={style} priority />
            <span>{style.name}</span>
          </a>
        </figure>)}
      </div>
      <div className="bx2-invite-copy">
        <h1 id="bx2-invite-title">一张能换上的<br />职场头像</h1>
        <p className="bx2-intro">挑一张喜欢的样片，上传正面照，拍一张自己的。</p>
        <div className="bx2-invite-links">
          <a className="bx2-primary" href="#new-samples">看全部样片</a>
          <a className="bx2-nav" href="/experience-v2/invite">我有邀请码</a>
        </div>
        <p className="bx2-caption">凭邀请码免费试用，无需付款。</p>
      </div>
    </section>
    {styles.length ? <PortraitGallery publicLanding styles={styles} /> :
      <section id="new-samples" className="bx2-index"><h2>样片正在更新</h2><p>暂时无法开始新创作，已保存的作品仍可下载。</p></section>}
    <section className="bx2-invite-cta" aria-labelledby="bx2-invite-cta-title">
      <h2 id="bx2-invite-cta-title">已经拍过了？</h2>
      <a className="bx2-primary" href="/experience-v2/works">查看我的作品</a>
    </section>
  </Frame>;
}
