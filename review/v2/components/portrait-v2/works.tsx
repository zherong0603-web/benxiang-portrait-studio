'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { V2Creation, V2Style, V2Work } from '@/lib/portrait-v2/contract';
import { creationState, GatewayError } from '@/lib/portrait-v2/contract';
import { makePortraitGateway, savePortraitDownload } from '@/lib/portrait-v2/gateway';
import { Frame, StageTitle, ordinaryStyleLabel } from './presentation';

type Props = { styles: V2Style[]; demo: boolean; pilot?: boolean; ownerKey?: string | null; signedIn: boolean; signInHref: string };
const workDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });
const pendingLabel = { ready: '未开始', queued: '已排队', running: '生成中', saved: '已保存', unknown: '待核对', failed: '生成失败' };

export default function V2Works({ styles, demo, pilot, ownerKey, signedIn, signInHref }: Props) {
  const gateway = useMemo(() => makePortraitGateway(styles, { pilotOwner: pilot && ownerKey || undefined }), [styles, pilot, ownerKey]);
  const [works, setWorks] = useState<V2Work[]>([]);
  const [pending, setPending] = useState<V2Creation[]>([]);
  const [loading, setLoading] = useState(signedIn);
  const [error, setError] = useState<{ login: boolean; text: string } | null>(null);
  const [downloadIssue, setDownloadIssue] = useState('');
  const downloading = useRef(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!signedIn) return;
    const abort = new AbortController();
    gateway.listWorks(abort.signal).then((result) => {
      if (!abort.signal.aborted) { setWorks(result.works); setPending(result.pending); }
    }).catch((issue: unknown) => {
      if (!abort.signal.aborted) setError({ login: issue instanceof GatewayError && issue.status === 401, text: issue instanceof GatewayError ? issue.message : '暂时无法查看作品，请再试一次。' });
    }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [gateway, signedIn, revision]);
  async function save(path: string) {
    if (downloading.current) return;
    downloading.current = true;
    setDownloadIssue('');
    try { await savePortraitDownload(path); }
    catch (issue) {
      if (issue instanceof GatewayError && issue.status === 401) setError({login:true,text:issue.message});
      else setDownloadIssue(issue instanceof GatewayError ? issue.message : '下载没有完成，请再试一次。');
    } finally { downloading.current = false; }
  }
  return <Frame theme="studio" design={false} demo={demo} pilot={pilot} works>
    <StageTitle title="我的作品">已有作品和未完成的创作都在这里。查看和下载不会再次生成。</StageTitle>
    {(!signedIn || error?.login) && <a className="bx2-primary" href={signInHref}>{error?.login ? '重新登录' : '登录后查看作品'}</a>}
    {!demo && !pilot && <p className="bx2-caption"><a href="/experience?v=D">在原工作台查看旧版完整创作</a></p>}
    {loading && <p role="status">正在读取已保存的作品…</p>}
    {error && <div className="bx2-alert" role="alert">{error.text}</div>}
    {downloadIssue && <div className="bx2-alert" role="alert">{downloadIssue}</div>}
    {error && !error.login && <button type="button" className="bx2-secondary" onClick={() => { setError(null); setLoading(true); setRevision((previous) => previous + 1); }}>再查看一次</button>}
    {signedIn && !loading && !error && <>
      {works.length > 0 ? <section aria-label="已保存作品" className="bx2-work-grid">
        {works.map((work) => <article key={work.id}>
          {work.sessionId
            ? <a href={'/experience-v2?session=' + work.sessionId + '&asset=' + work.id}><img src={work.url} width={1344} height={1792} alt={work.label + '的已保存肖像'} loading="lazy" /></a>
            : <img src={work.url} width={1344} height={1792} alt={work.label + '的已保存肖像'} loading="lazy" />}
          <h2>{work.label}</h2><small>{work.createdAt && <time dateTime={work.createdAt}>{workDate.format(new Date(work.createdAt))}</time>}</small>
          <a className="bx2-secondary" href={gateway.downloadAsset(work)} download aria-label={'下载' + work.label} onClick={(event) => {
            event.preventDefault();
            void save(gateway.downloadAsset(work));
          }}>下载</a>
        </article>)}
      </section> : pending.length === 0 && <div className="bx2-pane"><h2>还没有已保存的作品</h2><p>从喜欢的样片开始，完成的作品会出现在这里。</p>
        <a className="bx2-primary" href="/experience-v2">去选风格</a>
      </div>}
      {pending.length > 0 && <section className="bx2-pane bx2-pending-wrap" aria-labelledby="bx2-pending-label">
        <h2 id="bx2-pending-label">未完成的创作</h2>
        <ul className="bx2-pending">
          {pending.map((item) => <li key={item.id}>
            <a href={'/experience-v2?session=' + item.id}><span>{item.styleIds.map((id) => ordinaryStyleLabel(styles, id)).join('、')}</span><span>{pendingLabel[creationState(item, false)]}</span></a>
          </li>)}
        </ul>
      </section>}
    </>}
  </Frame>;
}
