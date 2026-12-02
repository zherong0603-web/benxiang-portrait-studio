'use client';

import { useRef, useState, type FormEvent } from 'react';

export function InviteAdminAuth({ signedIn, configured = true }: { signedIn: boolean; configured?: boolean }) {
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || !configured) return;
    active.current = true;
    setBusy(true);
    setIssue('');
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      const result = await fetch('/api/invite-pilot/admin/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(signedIn ? { action: 'logout' } : {
          action: 'login', username: data.get('username'), password: data.get('password'),
        }),
      });
      const payload = await result.json() as { error?: string };
      if (!result.ok) throw new Error(payload.error || '操作未完成，请重试');
      form.reset();
      window.location.replace('/experience-v2/admin');
    } catch (error) {
      setIssue(error instanceof Error ? error.message : '操作未完成，请重试');
      active.current = false;
      setBusy(false);
    }
  }

  if (!signedIn && !configured) return <p role="status">管理员登录尚未启用。请先在站点安全配置中设置管理员凭据。</p>;

  return <form method="post" action="/api/invite-pilot/admin/session" className={signedIn ? 'bx2-admin-logout' : 'bx2-pane bx2-pilot-form bx2-admin-login'} onSubmit={submit}>
    {!signedIn && <>
      <label>管理员账号<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={24} required /></label>
      <label>密码<input name="password" type="password" autoComplete="current-password" maxLength={256} required /></label>
    </>}
    <button className={signedIn ? 'bx2-secondary' : 'bx2-primary'} disabled={busy}>
      {signedIn ? '退出管理后台' : busy ? '正在登录…' : '登录'}
    </button>
    {issue && <p role="alert" className="bx2-alert">{issue}</p>}
  </form>;
}
