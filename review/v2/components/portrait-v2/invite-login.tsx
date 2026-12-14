'use client';

import { useInteractive } from './use-interactive';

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

export default function InviteLogin({ initialLogin = false, signedIn, destination, inWeChat }: { initialLogin?: boolean; signedIn: boolean; destination: string; inWeChat: boolean }) {
  const [busy, setBusy] = useState(false);
  const interactive = useInteractive();
  const [login, setLogin] = useState(initialLogin);
  const [notice, setNotice] = useState('');
  const [loginNotice, setLoginNotice] = useState(false);
  const [usePasskey, setUsePasskey] = useState(false);
  async function run(action: 'register' | 'login' | 'password-register' | 'password-login' | 'logout', data?: FormData) {
    setBusy(true);
    setNotice('');
    setLoginNotice(action === 'login' || action === 'password-login');
    try {
      if (action === 'logout') {
        await authenticate('logout');
        window.location.assign('/experience-v2/invite');
        return;
      }
      if (action === 'password-register' || action === 'password-login') {
        await authenticate(action, { handle: data?.get('handle'), password: data?.get('password'), code: data?.get('code') });
        window.location.assign(destination);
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
      const message = error instanceof Error && error.name === 'Error' ? error.message
        : action === 'login' || action === 'register' ? '设备验证未完成，请重试。' : '请求未完成，请检查网络后重试。';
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
  const submit = (action: 'register' | 'password-register' | 'password-login') => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy) void run(action, new FormData(event.currentTarget));
  };
  const alert = notice && <p className="bx2-alert" role="alert">{notice}</p>;
  return <>
    {inWeChat && <p className="bx2-status">微信内如无法注册、登录或下载，请点右上角「在浏览器打开」，继续体验。</p>}
    {signedIn && alert}
    {signedIn ? <div className="bx2-pilot-actions">
      <a className="bx2-primary" href={destination}>继续创作</a>
      <button className="bx2-secondary" disabled={!interactive || busy} onClick={() => void run('logout')}>退出登录</button>
      <button className="bx2-secondary" disabled={!interactive || busy} onClick={() => void deletePhotos()}>删除我的照片和作品</button>
    </div> : <div className="bx2-access-panel">
      <div className="bx2-modes" role="group" aria-label="账号入口">
        {['邀请码注册','账号登录'].map((label,index) => <button key={label} type="button" disabled={!interactive || busy}
          aria-pressed={login === !!index} onClick={() => { setLogin(!!index); setNotice(''); }}>{label}</button>)}
      </div>
      <form hidden={login} method="post" action="/api/invite-pilot/auth" className="bx2-pane bx2-pilot-form" onSubmit={submit(usePasskey ? 'register' : 'password-register')}>

        <label>邀请码<input disabled={!interactive} name="code" required autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={24} /></label>
        <label>账号名<input disabled={!interactive} name="handle" required autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={24} /></label>
        <p className="bx2-caption">账号名用 3 到 24 位字母或数字，也可以在中间或结尾加短横线、下划线。</p>
        {usePasskey
          ? <p>请按设备提示保存通行密钥。</p>
          : <label>设置密码<input disabled={!interactive} name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" placeholder="12 到 128 个字符" /></label>}
        {!loginNotice && alert}
        <button className="bx2-primary" disabled={!interactive || busy} type="submit">注册并登录</button>
        <button className="bx2-secondary" disabled={!interactive || busy} type="button" onClick={() => { setUsePasskey(!usePasskey); setNotice(''); }}>
          {usePasskey ? '改用密码注册' : '改用通行密钥注册'}
        </button>
      </form>
      <form hidden={!login} method="post" action="/api/invite-pilot/auth" className="bx2-pane bx2-pilot-form" onSubmit={submit('password-login')}>

        <label>登录账号<input disabled={!interactive} name="handle" required autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={24} /></label>
        <label>密码<input disabled={!interactive} name="password" type="password" required maxLength={128} autoComplete="current-password" /></label>
        {loginNotice && alert}
        <button className="bx2-primary" disabled={!interactive || busy} type="submit">登录</button>
        <button className="bx2-secondary" type="button" disabled={!interactive || busy} onClick={() => void run('login')}>用通行密钥登录</button>
      </form>
    </div>}
  </>;
}
