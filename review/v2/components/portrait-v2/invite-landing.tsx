import gallery from '@/lib/portrait-v2/portrait-gallery.json';
import { Frame, PortraitGallery } from './presentation';

const coverPaths = ['/samples/portrait-gallery/m14.jpg', '/samples/portrait-gallery/03a.jpg'];
const coverSamples = gallery.filter((sample) => coverPaths.includes(sample.path));
const startLabel = '用我的照片试一张';
const inviteUrl = '/experience-v2/invite';

export default function InviteLanding() {
  return <Frame theme="studio" design={false} demo={false} publicLanding>
    <section className="bx2-invite-hero" aria-labelledby="bx2-invite-title">
      <div className="bx2-invite-covers">
        {coverSamples.map((sample, index) => <figure key={sample.path}>
          <img src={sample.path} alt={sample.title + '肖像示范'} width={1344} height={1792}
            loading="eager" fetchPriority={index === 0 ? 'high' : undefined} />
          <figcaption>{sample.title}</figcaption>
        </figure>)}
      </div>
      <div className="bx2-invite-copy">
        <h1 id="bx2-invite-title">一张能换上的<br />职场头像</h1>
        <p className="bx2-intro">用一张自己的照片，做一张自然、得体的职场肖像。</p>
        <div className="bx2-invite-links">
          <a className="bx2-primary" href={inviteUrl}>{startLabel}</a>
          <a className="bx2-nav bx2-invite-gallery-link" href="#new-samples">看全部样片</a>
        </div>
        <p className="bx2-caption">凭邀请码免费试。11 张样片供参考，登录后可选 6 款。</p>
      </div>
    </section>
    <PortraitGallery publicLanding />
    <section className="bx2-invite-cta" aria-labelledby="bx2-invite-cta-title">
      <h2 id="bx2-invite-cta-title">手上有邀请码？</h2>
      <a className="bx2-primary" href={inviteUrl}>{startLabel}</a>
    </section>
  </Frame>;
}
