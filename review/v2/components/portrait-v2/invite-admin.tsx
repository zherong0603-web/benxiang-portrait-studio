'use client';

import './invite-admin.css';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import type { GenerationBudget } from '@/lib/creation-contract';
import { isP3Style } from '@/lib/portrait-v2/contract';
import { Portrait } from './presentation';
import type { AdminStyle, PilotAccountSummary, PilotCodeSummary, PilotWeek } from '@/lib/portrait-v2/invite-admin';
import type { PilotCapacity } from '@/lib/portrait-v2/invite-capacity';

const endpoint = '/api/invite-pilot/admin';

const when = (value: number) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
function codeStatus(code: PilotCodeSummary, now: number) {
  if (code.account) return '已使用';
  if (code.revokedAt !== null) return '已撤销';
  return code.expiresAt <= now ? '已过期' : '未使用';
}

function Budget({ budget }: { budget?: GenerationBudget }) {
  if (!budget) return <p>暂无可核对的全站预算。实际扣费请查服务商账单。</p>;
  const amount = (value: number) => (value / 1000000).toLocaleString('zh-CN', {
    style: 'currency', currency: budget.currency, minimumFractionDigits: 2, maximumFractionDigits: 6,
  });
  return <>
    <dl className="bx2-ledger">
      <div><dt>全站预算</dt><dd>{amount(budget.limitMicro)}</dd></div>
      <div><dt>已预留</dt><dd>{amount(budget.reservedMicro)}</dd></div>
      <div><dt>预算剩余</dt><dd>{amount(budget.remainingMicro)}</dd></div>
      <div><dt>每次最多预留</dt><dd>{amount(budget.perCallMicro)}</dd></div>
    </dl>
    <p className="bx2-caption">全站累计，币种 {budget.currency}。实际扣费尚未核实，请查服务商账单。</p>
    {budget.remainingMicro < budget.perCallMicro && <p role="alert">全站预算已不足一次生成。个人还有次数也无法生成。</p>}
  </>;
}
type Overview = { capacity: PilotCapacity; styles: AdminStyle[]; accounts: PilotAccountSummary[]; codes: PilotCodeSummary[]; week: PilotWeek; budget?: GenerationBudget };

async function read<T>(response: Response) {
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? '管理操作未完成');
  return result;
}

function accountProgress(row: PilotAccountSummary) {
  if (row.saved) return '在库 ' + row.saved + ' 张';
  if (row.used) return '暂无在库成片，可能已删除';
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
  const { week, accounts, codes, styles, capacity } = overview;
  const confirmed = accounts.filter(row => row.usable > 0).length;
  const reported = accounts.filter(row => row.usable + row.unsuitable + row.missing > 0).length;
  const needsHelp = accounts.filter(row => row.missing > 0).length;
  const [now, setNow] = useState(week.until);
  const [codeFilter, setCodeFilter] = useState('全部');
  const history = codes.filter(code => codeFilter === '全部' || codeStatus(code, now) === codeFilter);
  const pending = codes.filter(code => codeStatus(code, now) === '未使用');
  const [progress, setProgress] = useState('all');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [accountStatus, setAccountStatus] = useState('all');
  const matchingAccounts = overview.accounts.filter(account =>
    account.handle.toLowerCase().includes(query.trim().toLowerCase()) &&
    (progress === 'all' || (progress === 'check' && account.used > account.saved) ||
      (progress === 'missing' && account.missing > 0) || (progress === 'negative' && account.unliked > 0) || (progress === 'empty' && account.used >= account.quota)) &&
    (accountStatus === 'all' || Boolean(account.enabled) === (accountStatus === 'enabled')),
  );
  const accountsByHandle = new Map(overview.accounts.map(account => [account.handle, account]));
  const [issue, setIssue] = useState('');
  const [notice, setNotice] = useState('');
  const [latest, setLatest] = useState<{ id: string; code: string; expiresAt: number; quota: number } | null>(null);
  const [shareText, setShareText] = useState('');

  const nextExpiry = Math.min(...pending.map(code => code.expiresAt), latest?.expiresAt ?? Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => {
      setNow(nextExpiry);
      setNotice('有邀请码已过期，点「刷新数据」核对可分配次数。');
      if (latest && latest.expiresAt <= nextExpiry) {
        setLatest(null);
        setShareText('');
        setNotice('新邀请码已过期，点「刷新数据」核对可分配次数。');
      }
    }, Math.max(0, nextExpiry - now));
    return () => window.clearTimeout(timer);
  }, [latest, nextExpiry, now]);

  async function reload(current = latest) {
    const fresh = await read<Overview>(await fetch(endpoint, { cache: 'no-store' }));
    setOverview(fresh);
    setNow(fresh.week.until);
    const row = fresh.codes.find(code => current?.id === code.id);
    if (current && (!row || codeStatus(row, fresh.week.until) !== '未使用')) {
      setLatest(null);
      setShareText('');
      setNotice('该邀请码已失效或已被使用，请核对记录。');
      return false;
    }
    return fresh;
  }

  async function update(action: string, values: Record<string, unknown> = {}) {
    if (busy) return;
    setBusy(true);
    setIssue('');
    setNotice('');
    setShareText('');
    let saved = false;
    try {
      if (action === 'refresh' || action === 'copy') {
        const fresh = await reload();
        if (!fresh) return;
        if (action === 'refresh') { setNotice('数据已刷新。'); return; }
        if (!latest || !shareUrl) return;
        if (!fresh.styles.some(style => style.visible)) {
          setIssue('没有可拍的款式。请先上架一款，再分享邀请。');
          return;
        }
        if (!fresh.capacity.configured || fresh.capacity.shortfallCalls > 0) {
          setIssue('可用次数不足或未核实，暂时不能分享。请先核对全站费用。');
          return;
        }
        const message = [
          '来本相拍一张职业照。先看样片，选好后点「拍同款」，用下面的邀请码注册。',
          '链接：' + shareUrl,
          '邀请码：' + latest.code,
          '注册后有 ' + latest.quota + ' 次生成机会。请在 ' + when(latest.expiresAt) + '（北京时间）前注册。',
        ].join('\n');
        try {
          await navigator.clipboard.writeText(message);
          setNotice('已复制链接和邀请码。');
        } catch {
          setShareText(message);
          setNotice('请手动复制下方邀请内容。');
        }
        return;
      }
      const result = await read<{ id: string; code: string; expiresAt: number }>(await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...values }) }));
      saved = true;
      let current = latest;
      if (action === 'create') {
        current = { ...result, quota: Number(values.quota) };
        setLatest(current);
        setCodeFilter('全部');
      }
      if (action === 'revoke') {
        if (latest?.id === values.id) { current = null; setLatest(null); }
        setNotice('邀请码已撤销。');
      }
      if (action === 'visibility') setNotice(String(values.styleId) + (values.visible ? ' 已上架。' : ' 已下架。'));
      if (action === 'quota') setNotice('总额度已更新。');
      if (action === 'enabled') setNotice(values.enabled ? '账号已重新启用。' : '账号已停用。');
      await reload(current);
    } catch (error) {
      setIssue(saved ? '已保存，但列表更新失败。请点刷新数据，勿重复提交。' :
        error instanceof TypeError ? '网络异常，请刷新数据核对结果。' :
        error instanceof Error ? error.message : '操作未完成，请刷新数据。');
    } finally { setBusy(false); }
  }
  function saveQuota(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    if (busy) return;
    const quota = Number(new FormData(event.currentTarget).get('quota'));
    void update(id ? 'quota' : 'create', { id, quota });
  }
  return <div className="bx2-admin">
    <nav aria-label="试用管理分区">
      <a href="#invite-create-heading">发邀请码</a>
      <a href="#invite-users-heading">用户管理</a>
      <a href="#invite-history-heading">发码记录</a>
      <a href="#invite-styles">摄影风格</a>
      <a href="#invite-feedback">成片反馈</a>
      <a href="#invite-costs">费用</a>
    </nav>
    {(issue || notice) && <div className="bx2-admin-message">
      {issue && <p role="alert">{issue}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>}
    <section className="bx2-pilot-panel" aria-labelledby="invite-overview">
      <div className="bx2-admin-heading">
        <h2 id="invite-overview">经营概览</h2>
        <span>北京时间 {when(week.until)} <button className="bx2-quiet" disabled={busy} onClick={() => void update('refresh')}>刷新数据</button></span>
      </div>
      <dl className="bx2-ledger">
        <div><dt>还能分配</dt><dd>{capacity.configured ? capacity.availableCalls + ' 次' : '待核对'}</dd></div>
        <div><dt>待领取邀请码</dt><dd>{pending.length} 个</dd></div>
        <div><dt>试用账号</dt><dd>{accounts.length} 个</dd></div>
        <div><dt>自报拿到且愿用</dt><dd>{confirmed} 个账号</dd></div>
      </dl>
      <p className="bx2-caption">近 7 天新增 {week.newAccounts} 个账号，在库新作 {week.saved} 张。按全部在库作品统计，{reported} 个账号反馈了取图情况，{accounts.length - reported} 个暂无反馈。</p>
      {needsHelp > 0 && <a className="bx2-quiet" href="#invite-users-heading" onClick={() => {
        setProgress('missing'); setAccountStatus('all'); setQuery('');
      }}>查看有作品未拿到的 {needsHelp} 个账号</a>}
    </section>
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-create-heading">
      <h2 id="invite-create-heading">发邀请码</h2>
      <p>一人一码，7 天内有效。请先保存新码，刷新或再次发码后无法找回。</p>
      <p className="bx2-caption">全站剩余 {capacity.remainingCalls} 次，已为账号保留 {capacity.accountCalls} 次，待领码保留 {capacity.codeCalls} 次。</p>
      {!styles.some(style => style.visible) && <p role="alert">请先上架一款摄影风格，再邀请朋友。</p>}
      {!capacity.configured ? <p role="alert">还不能核对全站可用次数，暂停发码。</p>
        : capacity.shortfallCalls > 0 ? <p role="alert">已分配次数超出可用量 {capacity.shortfallCalls} 次。{capacity.codeCalls ? '请撤销未用码或调低额度。' : '请核对账号剩余次数。'}</p>
        : !capacity.availableCalls && <p role="status">{capacity.remainingCalls ? '可用次数已分完。' : '全站次数已用完，暂停发码。'}{capacity.codeCalls > 0 && '撤销未领取的码可以收回次数。'}</p>}
      <form className="bx2-pilot-actions" onSubmit={saveQuota}>
        <label>可生成次数 <input type="number" name="quota" min={1} max={Math.min(100, capacity.availableCalls || 1)}
          key={capacity.availableCalls} disabled={!capacity.availableCalls || busy}
          defaultValue={capacity.availableCalls ? Math.min(3, capacity.availableCalls) : ''} required /></label>
        <button type="submit" className="bx2-primary" disabled={busy || !capacity.availableCalls || !styles.some(style => style.visible)}>生成一次性邀请码</button>
      </form>
      {latest && <div className="bx2-pane bx2-pilot-form">
        <p>{shareUrl ? '把试用链接和邀请码一起发给朋友。' : '这个邀请码只在本机有效，请勿转发。'}有效期至 {when(latest.expiresAt)}。</p>
        <label>新邀请码<input autoComplete="off" readOnly value={latest.code} onFocus={event => event.target.select()} /></label>
        {shareUrl ? <>
          <a href={shareUrl}>打开正式试用页</a>
          <button type="button" className="bx2-secondary" disabled={busy || !capacity.configured || capacity.shortfallCalls > 0 || !styles.some(style => style.visible)} onClick={() => void update('copy')}>复制链接和邀请码</button>
          {shareText && <label>试用邀请<textarea readOnly rows={5} value={shareText} onFocus={event => event.target.select()} /></label>}
        </> : <Link href="/" prefetch={false}>在本机打开试用页</Link>}
      </div>}
    </section>
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-users-heading">
      <div className="bx2-admin-heading">
        <h2 id="invite-users-heading">账号与用量</h2>
        <span>{matchingAccounts.length} / {accounts.length} 个试用账号</span>
      </div>
      <div className="bx2-admin-filters">
        <label>账号<input type="search" placeholder="搜索账号名" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label>账号状态<select aria-label="账号状态" value={accountStatus} onChange={event => setAccountStatus(event.target.value)}>
          <option value="all">全部</option><option value="enabled">启用</option><option value="disabled">停用</option>
        </select></label>
        <label>跟进事项<select value={progress} onChange={event => setProgress(event.target.value)}>
          <option value="all">全部</option><option value="missing">还没拿到照片</option><option value="check">占用次数多于成片</option>
          <option value="negative">收到不像我反馈</option><option value="empty">没有剩余次数</option>
        </select></label>
        <button className="bx2-secondary" type="button" onClick={() => { setQuery(''); setAccountStatus('all'); setProgress('all'); }}>重置筛选</button>
      </div>
      {!matchingAccounts.length ? <p role="status">{overview.accounts.length ? '没有符合条件的账号。' : '还没有注册账号。朋友用邀请码注册后会显示在这里。'}</p> : <div className="bx2-table-scroll">
        <table className="bx2-pilot-table" role="table">
          <caption className="sr-only">试用账号和生图用量</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col">账号</th><th scope="col">状态</th><th scope="col">个人剩余次数</th><th scope="col">进度与评价</th><th scope="col">操作</th></tr></thead>
          <tbody role="rowgroup">{matchingAccounts.map(account => <tr key={account.id} role="row">
            <th scope="row" role="rowheader">{account.handle}</th>
            <td role="cell"><span className="bx2-pilot-field" aria-hidden="true">状态</span><span className="bx2-admin-status" data-enabled={Boolean(account.enabled)}>{account.enabled ? '启用' : '停用'}</span></td>
            <td role="cell"><span className="bx2-pilot-field" aria-hidden="true">个人剩余次数</span>{Math.max(0, account.quota - account.used)} 次 <small>已占用 {account.used} 次</small></td>
            <td role="cell"><span className="bx2-pilot-field" aria-hidden="true">进度与评价</span>
              <div>{accountProgress(account)}{account.saved > 0 && <>
                <small>{votes(account.liked, account.unliked, account.saved)}</small>
                <small>{account.usable + account.unsuitable + account.missing
                  ? '拿到愿用 ' + account.usable + '，暂不用 ' + account.unsuitable + '，未拿到 ' + account.missing
                  : '尚无取图反馈'}</small>
              </>}</div>
            </td>
            <td role="cell" className="bx2-pilot-controls">
              <details>
                <summary>查看与管理</summary>
                <p className="bx2-caption">注册于 {when(account.createdAt)}<br />上次登录 {account.lastLoginAt ? when(account.lastLoginAt) : '尚未登录'}</p>
                <form className="bx2-pilot-actions" onSubmit={(event) => saveQuota(event, account.id)}>
                  <label>总生成次数（含已占用） <input aria-label={account.handle + ' 总生成额度'} type="number" name="quota" min={0} max={100}
                    defaultValue={account.quota} key={account.quota} required /></label>
                  <button className="bx2-secondary" disabled={busy}>保存额度</button>
                </form>
                <p className="bx2-caption">停用保留剩余次数。调低总次数可释放未用额度。</p>
                <button type="button" className="bx2-secondary" disabled={busy} onClick={() => void update('enabled', { id: account.id, enabled: !account.enabled })}>
                  {account.enabled ? '停用账号' : '重新启用'}
                </button>
              </details>
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-history-heading">
      <div className="bx2-admin-heading">
        <h2 id="invite-history-heading">邀请码记录</h2>
        <select aria-label="邀请码状态" value={codeFilter} onChange={event => setCodeFilter(event.target.value)}>
          {['全部','未使用','已使用','已过期','已撤销'].map(status => <option key={status}>{status}</option>)}
        </select>
      </div>
      {!history.length && <p>{codes.length ? '没有符合条件的邀请码。' : '还没有发过邀请码。'}</p>}
      <ul className="bx2-pilot-list">{history.map(code => {
        const account = code.account ? accountsByHandle.get(code.account) : undefined;
        const status = codeStatus(code, now);
        return <li key={code.id}>
          <span>{code.account ? '已用于 ' + code.account : status} · 发码时 {code.quota} 次
            {account && <> · 已占用 {account.used} 次 · 剩余 {Math.max(0, account.quota - account.used)} 次</>}
            <small>发码 {when(code.createdAt)} · 到期 {when(code.expiresAt)}</small>
          </span>
          {status === '未使用' && <button type="button" className="bx2-secondary" disabled={busy}
            onClick={() => void update('revoke', { id: code.id })}>撤销邀请码</button>}
        </li>;
      })}</ul>
    </section>
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-styles">
      <div className="bx2-admin-heading">
        <h2 id="invite-styles">摄影风格</h2>
        <span>已上架 {styles.filter(style => style.visible).length} / {styles.length} 款</span>
      </div>
      <p>只列出配方可用的款式。下架后，访客不能再选择该款。</p>
      <ul className="bx2-admin-styles">
        {styles.map(style => {
          const action = style.visible ? '下架' : '上架';
          return <li key={style.id}>
            <Portrait style={style} />
            <div>
              <small>{style.id} · {isP3Style(style.id) ? '新增款' : '原有款'}</small>
              <strong>{style.name}</strong>
              <span className="bx2-admin-status" data-enabled={style.visible}>{style.visible ? '已上架' : '已下架'}</span>
            </div>
            <button className="bx2-secondary" type="button" aria-label={action + ' ' + style.id} disabled={busy}
              onClick={() => void update('visibility', { styleId: style.id, visible: !style.visible })}>{action}</button>
          </li>;
        })}
      </ul>
    </section>
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-feedback">
      <h2 id="invite-feedback">成片反馈</h2>
      <p>近 7 天保存 {week.saved} 张，{votes(week.liked, week.unliked, week.saved)}。</p>
      <ul className="bx2-pilot-list">{week.styles.map(style => <li key={style.styleId}>
        <span>{styles.find(item => item.id === style.styleId)?.name ?? styleNames[style.styleId] ?? '历史款 ' + style.styleId} · {style.saved} 张 · {votes(style.liked, style.unliked, style.saved)}</span>
        <span>{style.reviewers} 个账号评价，其中 {style.negativeReviewers} 个选过不像我</span>
      </li>)}</ul>
      <p className="bx2-caption">取图情况由本人填写，按仍在库的作品统计。以上款式只统计近 7 天保存且仍在库的成片。每张只计一次，未评价不计入像我比例。</p>
    </section>
    <section className="bx2-index bx2-pilot-panel" aria-labelledby="invite-costs">
      <h2 id="invite-costs">全站费用</h2>
      <Budget budget={overview.budget} />
    </section>
  </div>;
}
