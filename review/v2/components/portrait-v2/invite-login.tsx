'use client';

import { browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { useState, type FormEvent } from 'react';

async function authenticate<T = { ok: true }>(action: string, values: Record<string, unknown> = {}) {
  const response = await fetch('/api/invite-pilot/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...values }),
  });
  const reply = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(reply.error ?? '登录请求未完成');
  return reply;
}

export default function InviteLogin({ signedIn, destination, inWeChat }: { signedIn: boolean; destination: string; inWeChat: boolean }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function run(action: 'register' | 'login' | 'logout', data?: FormData) {
    setBusy(true);
    setNotice('');
    try {
      if (action === 'logout') {
        await authenticate('logout');
        window.location.assign('/experience-v2/invite');
        return;
      }
      if (!browserSupportsWebAuthn()) throw new Error('请用支持通行密钥的浏览器打开，例如手机或电脑系统浏览器。');
      if (action === 'register') {
        const start = await authenticate<{ ticket: string; options: PublicKeyCredentialCreationOptionsJSON }>(
          'begin-register', { code: data?.get('code'), handle: data?.get('handle') });
        const response = await startRegistration({ optionsJSON: start.options });
        await authenticate('finish-register', { ticket: start.ticket, response });
      } else {
        const start = await authenticate<{ ticket: string; options: PublicKeyCredentialRequestOptionsJSON }>('begin-login');
        const response = await startAuthentication({ optionsJSON: start.options });
        await authenticate('finish-login', { ticket: start.ticket, response });
      }
      window.location.assign(destination);
    } catch (error) {
      const message = error instanceof Error && error.name === 'Error' ? error.message : '设备验证未完成，请重试。';
      setNotice(message === '邀请码无效或已到期'
        ? '邀请码不能使用。请联系发码人领取新码。已注册的朋友可登录原账号。'
        : message);
      setBusy(false);
    }
  }
  async function deletePhotos() {
    if (busy || !window.confirm('确定永久删除这个账号的全部照片和作品？')) return;
    setBusy(true);
    try {
      const response = await fetch('/api/studio', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'DELETE_ALL' }),
      });
      const result = await response.json() as { error?: string; deleted?: boolean };
      if (!response.ok || !result.deleted) throw new Error(result.error ?? '删除未完成');
      setNotice('照片和作品已移出你的账号。');
    } catch (error) { setNotice(error instanceof Error ? error.message : '删除未完成'); }
    finally { setBusy(false); }
  }
  const register = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy) void run('register', new FormData(event.currentTarget));
  };
  return <>
    {inWeChat && <p className="bx2-status">微信内如无法注册、登录或下载，请点右上角「在浏览器打开」，继续体验。</p>}
    {notice && <p className="bx2-alert" role="alert">{notice}</p>}
    {signedIn ? <div className="bx2-pilot-actions">
      <a className="bx2-primary" href={destination}>继续创作</a>
      <button className="bx2-secondary" disabled={busy} onClick={() => void run('logout')}>退出登录</button>
      <button className="bx2-secondary" disabled={busy} onClick={() => void deletePhotos()}>删除我的照片和作品</button>
    </div> : <div className="bx2-pilot-columns">
      <form method="post" action="/api/invite-pilot/auth" className="bx2-pane bx2-pilot-form" onSubmit={register}>
        <h2>用邀请码注册</h2>
        <label>邀请码<input name="code" required autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={24} /></label>
        <label>账号名<input name="handle" required autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={24} /></label>
        <p className="bx2-caption">账号名使用字母或数字。注册时会请设备设置通行密钥。</p>
        <button className="bx2-primary" disabled={busy} type="submit">注册并登录</button>
      </form>
      <section className="bx2-pane bx2-pilot-form">
        <h2>已有本相账号</h2>
        <p>用注册时保存的通行密钥登录，继续创作或查看作品。</p>
        <button className="bx2-secondary" disabled={busy} onClick={() => void run('login')}>用通行密钥登录</button>
      </section>
    </div>}
  </>;
}
