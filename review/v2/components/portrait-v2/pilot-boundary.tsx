'use client';

import { pilotRecheck } from '@/lib/portrait-v2/pilot-session';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const key = 'bx-pilot-session-changed';

// Broadcast a change only. No identity, cookie, photo, or login token leaves this tab.
export function announcePilotChange() {
  try { localStorage.setItem(key, crypto.randomUUID()); }
  catch { /* A visible tab also checks the session when restored. */ }
}

export function PilotBoundary({ owner, children }: { owner?: string | null; children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'ready' | 'checking' | 'changed' | 'offline'>('ready');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!owner) return;
    let changed = false;
    let pending: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => { clearTimeout(timer); pending?.abort(); pending = undefined; };
    const hide = () => {
      if (changed) return;
      stop();
      // Hide the cached paint before the browser freezes a page.
      if (content.current) content.current.hidden = true;
      setStatus('checking');
    };
    const verify = async () => {
      if (changed) return;
      hide();
      const controller = pending = new AbortController();
      timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch('/api/invite-pilot/auth?check=owner', {
          cache: 'no-store', redirect: 'error', headers: { 'X-Portrait-Owner': owner }, signal: controller.signal,
        });
        if (controller !== pending) return;
        if (response.status === 204) {
          if (content.current) content.current.hidden = false;
          setStatus('ready');
        } else {
          changed = response.status === 401;
          setStatus(changed ? 'changed' : 'offline');
        }
      } catch { if (controller === pending) setStatus('offline'); }
      finally { if (controller === pending) stop(); }
    };
    const visibility = () => { if (document.hidden) hide(); else void verify(); };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) visibility(); };
    const storage = (event: StorageEvent) => { if (event.key === key) visibility(); };
    window.addEventListener(pilotRecheck, visibility);
    window.addEventListener('storage', storage);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', visibility);
    if (retry) void verify();
    return () => {
      stop();
      window.removeEventListener(pilotRecheck, visibility);
      window.removeEventListener('storage', storage);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [owner, retry]);
  if (!owner) return children;
  return <>
    {status !== 'ready' && <main className="bx2 bx2-studio"><section className="bx2-wrap bx2-admin-entry" role="status">
      {status === 'changed' ? <><p>账号已切换或已退出。为保护隐私，已隐藏原账号的照片。</p>
        <a className="bx2-primary" href="/experience-v2/invite">查看当前账号</a></>
        : status === 'offline' ? <><p>暂时无法核对账号。请检查网络后再试。</p>
          <button className="bx2-secondary" onClick={() => setRetry(value => value + 1)}>重新核对账号</button></>
        : '正在核对账号…'}
    </section></main>}
    {status !== 'changed' && <div ref={content} hidden={status !== 'ready'}>{children}</div>}
  </>;
}
