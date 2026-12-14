'use client';

import { useState, type FormEvent } from 'react';
import type { GenerationBudget } from '@/lib/creation-contract';
import type { PilotAccountSummary, PilotCodeSummary, PilotWeek } from '@/lib/portrait-v2/invite-admin';
import { pilotInvitePath } from '@/lib/portrait-v2/invite-sharing';

const endpoint = '/api/invite-pilot/admin';

const when = (value: number) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const yuan = (value: number) => '¥' + (value / 1000000).toFixed(2);
type Overview = { accounts: PilotAccountSummary[]; codes: PilotCodeSummary[]; week: PilotWeek; budget?: GenerationBudget };

async function read<T>(response: Response) {
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? '管理操作未完成');
  return result;
}

function accountProgress(row: PilotAccountSummary) {
  if (row.saved) return '已保存 ' + row.saved + ' 张' + (row.used > row.saved ? '，另有 ' + (row.used - row.saved) + ' 次待核对' : '');
  if (row.used) return '有用量，暂未见成片';
  if (row.created) return '已建单，暂未见用量';
  return row.uploaded ? '已上传，暂未见创作' : '已注册，暂未见上传';
}
function votes(liked: number, unliked: number, saved: number) {
  const total = liked + unliked;
  if (!total) return '暂无评价';
  return '像我 ' + liked + '/' + total + '，不像我 ' + unliked + '，未评价 ' + (saved - total);
}

export default function InviteAdmin({ initial, shareUrl, styleNames }: {
  initial: Overview; shareUrl: string | null; styleNames: Record<string, string>;
}) {
  const [overview, setOverview] = useState(initial);
  const { week } = overview;
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [accountStatus, setAccountStatus] = useState('all');
  const matchingAccounts = overview.accounts.filter(account =>
    account.handle.toLowerCase().includes(query.trim().toLowerCase()) &&
    (accountStatus === 'all' || Boolean(account.enabled) === (accountStatus === 'enabled')),
  );
  const accountsByHandle = new Map(overview.accounts.map(account => [account.handle, account]));
  const [issue, setIssue] = useState('');
  const [notice, setNotice] = useState('');
  const [latest, setLatest] = useState<{ id: string; code: string; expiresAt: number; quota: number } | null>(null);
  const [shareText, setShareText] = useState('');

  async function copyInvitation() {
    if (!latest || !shareUrl) return;
    const message = [
      '本相肖像工作室试用',
      '链接：' + shareUrl,
      '邀请码：' + latest.code,
      '可生成 ' + latest.quota + ' 张。有效期至 ' + when(latest.expiresAt) + '。',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(message);
      setNotice('已复制链接和邀请码，可以发给朋友。');
    } catch {
      setShareText(message);
    }
  }
  async function update(action: string, values: Record<string, unknown>) {
    setBusy(true);
    setIssue('');
    setNotice('');
    try {
      const result = await read<{ id: string; code: string; expiresAt: number }>(await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...values }) }));
      if (action === 'create') {
        setLatest({ ...result, quota: Number(values.quota) });
        setShareText('');
      }
      if (action === 'revoke' && latest?.id === values.id) {
        setLatest(null);
        setShareText('');
      }
      setOverview(await read<Overview>(await fetch(endpoint, { cache: 'no-store' })));
      if (action === 'quota') setNotice('总额度已更新。');
      if (action === 'enabled') setNotice(values.enabled ? '账号已重新启用。' : '账号已停用。');
    } catch (error) {
      setIssue(error instanceof Error ? error.message : '管理操作未完成，请刷新核对后继续');
    } finally { setBusy(false); }
  }
  function saveQuota(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    if (busy) return;
    const quota = Number(new FormData(event.currentTarget).get('quota'));
    void update(id ? 'quota' : 'create', { id, quota });
  }
  return <div className="bx2-admin">
    {issue && <p className="bx2-alert" role="alert">{issue}</p>}
    {notice && <p className="bx2-status" role="status">{notice}</p>}
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-users-heading">
      <div className="bx2-admin-heading">
        <h2 id="invite-users-heading">账号与用量</h2>
        <a className="bx2-primary" href="#invite-create-heading">发邀请码</a>
      </div>
      <details>
        <summary>近 7 天 · 新增 {week.newAccounts} 个账号，保存 {week.saved} 张，{votes(week.liked, week.unliked, week.saved)}</summary>
        <p className="bx2-caption">截至 {when(week.until)}。按仍在库的成片统计，每张只计一次。未评价的照片不计入像我比例。</p>
        {week.styles.map(style => <p className="bx2-caption" key={style.styleId}>
          {styleNames[style.styleId] ?? '历史款'} · {style.saved} 张 · {votes(style.liked, style.unliked, style.saved)} · {style.reviewers} 个账号评价，其中 {style.negativeReviewers} 个选过不像我
        </p>)}
      </details>
      <div className="bx2-admin-filters">
        <label>账号<input type="search" placeholder="搜索账号名" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label>账号状态<select aria-label="账号状态" value={accountStatus} onChange={event => setAccountStatus(event.target.value)}>
          <option value="all">全部</option><option value="enabled">启用</option><option value="disabled">停用</option>
        </select></label>
        <button className="bx2-secondary" type="button" onClick={() => { setQuery(''); setAccountStatus('all'); }}>重置筛选</button>
      </div>
      {overview.budget && <p className="bx2-caption">
        全站已预留 {yuan(overview.budget.reservedMicro)}，剩余 {yuan(overview.budget.remainingMicro)}。实际扣费另行核对。
      </p>}
      {!matchingAccounts.length ? <p role="status">{overview.accounts.length ? '没有符合条件的账号。' : '还没有注册账号。'}</p> : <div className="bx2-table-scroll">
        <table className="bx2-pilot-table" role="table">
          <caption className="sr-only">试用账号和生图用量</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col">账号</th><th scope="col">状态</th><th scope="col">个人剩余次数</th><th scope="col">进度与评价</th><th scope="col">操作</th></tr></thead>
          <tbody role="rowgroup">{matchingAccounts.map(account => <tr key={account.id} role="row">
            <th scope="row" role="rowheader">{account.handle}</th>
            <td role="cell"><span className="bx2-pilot-field" aria-hidden="true">状态</span><span className="bx2-admin-status" data-enabled={Boolean(account.enabled)}>{account.enabled ? '启用' : '停用'}</span></td>
            <td role="cell"><span className="bx2-pilot-field" aria-hidden="true">个人剩余次数</span>{Math.max(0, account.quota - account.used)} 次 <small>已占用 {account.used} 次</small></td>
            <td role="cell"><span className="bx2-pilot-field" aria-hidden="true">进度与评价</span>
              <div>{accountProgress(account)}{account.saved > 0 && <small>{votes(account.liked, account.unliked, account.saved)}</small>}</div>
            </td>
            <td role="cell" className="bx2-pilot-controls">
              <details>
                <summary>查看与管理</summary>
                <p className="bx2-caption">上次登录 {account.lastLoginAt ? when(account.lastLoginAt) : '尚未登录'}</p>
                <form className="bx2-pilot-actions" onSubmit={(event) => saveQuota(event, account.id)}>
                  <label>总生成额度 <input aria-label={account.handle + ' 总生成额度'} type="number" name="quota" min={0} max={100}
                    defaultValue={account.quota} key={account.quota} required /></label>
                  <button className="bx2-secondary" disabled={busy}>保存额度</button>
                </form>
                <button type="button" className="bx2-secondary" disabled={busy} onClick={() => void update('enabled', { id: account.id, enabled: !account.enabled })}>
                  {account.enabled ? '停用账号' : '重新启用'}
                </button>
              </details>
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-create-heading">
      <h2 id="invite-create-heading">发邀请码</h2>
      <form className="bx2-pilot-actions" onSubmit={saveQuota}>
        <label>可生成张数 <input type="number" name="quota" min={1} max={100} defaultValue={3} required /></label>
        <button type="submit" className="bx2-primary" disabled={busy}>生成一次性邀请码</button>
      </form>
      {latest && <div className="bx2-pane bx2-pilot-form">
        <p>{shareUrl ? '把试用链接和邀请码一起发给朋友。' : '这个邀请码只在本机有效，请勿转发。'}有效期至 {when(latest.expiresAt)}。</p>
        <label>新邀请码<input readOnly value={latest.code} onFocus={event => event.target.select()} /></label>
        {shareUrl ? <>
          <a href={shareUrl}>打开正式试用页</a>
          <button type="button" className="bx2-secondary" onClick={() => void copyInvitation()}>复制链接和邀请码</button>
          {shareText && <label>试用邀请<textarea readOnly rows={5} value={shareText} onFocus={event => event.target.select()} /></label>}
        </> : <a href={pilotInvitePath}>在本机打开试用页</a>}
      </div>}
    </section>
    {!!overview.codes.length && <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-history-heading">
      <h2 id="invite-history-heading">邀请码记录</h2>
      <ul className="bx2-pilot-list">{overview.codes.map(code => {
        const account = code.account ? accountsByHandle.get(code.account) : undefined;
        return <li key={code.id}>
          <span>{code.account ? '已用于 ' + code.account : code.revokedAt ? '已撤销' : '未使用'} · 发码时 {code.quota} 张 · 有效期至 {when(code.expiresAt)}
            {account && <> · 已占用 {account.used} 次 · 剩余 {Math.max(0, account.quota - account.used)} 次</>}
          </span>
          {!code.account && !code.revokedAt && <button type="button" className="bx2-secondary" disabled={busy}
            onClick={() => void update('revoke', { id: code.id })}>撤销邀请码</button>}
        </li>;
      })}</ul>
    </section>}
  </div>;
}
