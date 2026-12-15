'use client';

import { recheckPilotOwner } from '@/lib/portrait-v2/pilot-session';
import { useInteractive } from './use-interactive';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { GenerationCapability } from '@/lib/creation-contract';
import {
  creationState, feeFor, fileIssue, GatewayError, isCreationId, isP3Style, isV2Style, money, previewCapability,
  type PortraitGateway, type Stage, type StyleId, type Theme, type V2Creation, type V2Decision, type V2Draft, type V2Reference, type V2Style,
} from '@/lib/portrait-v2/contract';
import { makePrototype } from '@/lib/portrait-v2/prototype';
import { makePortraitGateway, savePortraitDownload } from '@/lib/portrait-v2/gateway';
import { Frame, Home, Portrait, StageTitle, StyleChoice } from './presentation';

import type { Delivery } from '@/lib/portrait-v2/invite-feedback';

const deliveryLabels = { usable: '拿到了，愿意用', unsuitable: '拿到了，暂时不用', missing: '还没拿到' };

function DeliveryFeedback({ sessionId, assetId, initial }: { sessionId: string; assetId: string; initial: Delivery | null }) {
  const [answer, setAnswer] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function report(delivery: Delivery) {
    if (busy) return;
    setBusy(true);
    setError('');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 8000);
    try {
      const response = await fetch('/api/invite-pilot/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
        body: JSON.stringify({ sessionId, assetId, delivery }),
      });
      if (response.status === 401) { recheckPilotOwner(); return setError('登录已过期，请重新登录。'); }
      if (!response.ok || (await response.json() as {delivery?: unknown}).delivery !== delivery) throw new Error();
      setAnswer(delivery);
    } catch { setError('暂时无法确认，请刷新后核对。下载不受影响。'); }
    finally { clearTimeout(timer); setBusy(false); }
  }
  return <details className="bx2-delivery">
    <summary>{answer ? '取图反馈 · ' + deliveryLabels[answer] : '拿到原图了吗？'}</summary>
    <p className="bx2-caption">下载后能打开这张照片吗？邀请人能看到你的回答。可跳过，也可以修改。</p>
    <div className="bx2-filters">{(Object.keys(deliveryLabels) as Delivery[]).map(value =>
      <button type="button" key={value} aria-pressed={answer === value} disabled={busy}
        onClick={() => void report(value)}>{deliveryLabels[value]}</button>)}</div>
    {error && <p role="alert">{error}</p>}
    {answer && <p role="status">{answer === 'missing' ? '已记录，管理员可查看。可在浏览器里登录原账号，打开「我的作品」再下载，不占次数。' : '已记录取图反馈。'}</p>}
  </details>;
}

async function requestFeedback(url: string, signal: AbortSignal, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: 'no-store', signal });
  if (response.status === 401) { recheckPilotOwner(); throw new GatewayError(401, '登录已过期。请重新登录查看这张作品。'); }
  const reply: unknown = response.ok ? await response.json() : null;
  if (!reply || typeof reply !== 'object' || !('decision' in reply)) throw new Error();
  const value = reply.decision;
  const delivery = 'delivery' in reply ? reply.delivery : null;
  if (delivery !== null && delivery !== 'usable' && delivery !== 'unsuitable' && delivery !== 'missing') throw new Error();
  if (value === 'like' || value === 'unlike' || (value === null && !init)) {
    return { decision: value as V2Decision | null, delivery: delivery as Delivery | null };
  }
  throw new Error();
}

const acceptedTypes = 'image/jpeg,image/png,image/webp';
const statusCopy = {
  ready: { title: '未开始', text: '创作要求已经保存。只有你确认费用并点击生成，才会处理这张照片。' },
  queued: { title: '已排队', text: '请求已经登记。可以稍后回来查看，刷新不会重复提交。' },
  running: { title: '生成中', text: '请尽量停留在这一页。如果离开，可以从「我的作品」核对是否已保存。' },
  saved: { title: '已保存', text: '你可以下载照片，也可以在浏览器里标记照片是否像你。' },
  unknown: { title: '待核对', text: '当前还不能确认结果。先查看已有记录，系统不会自动再次生成。' },
  failed: { title: '生成失败', text: '目前没有已保存的照片。请核对记录，网站不会自动再次生成。' },
} as const;

type Props = {
  styles: V2Style[]; theme?: Theme; design?: boolean; demo: boolean; pilot?: boolean; signedIn: boolean; ownerKey: string | null;
  signInHref: string; startSessionId?: string; startAssetId?: string; startStyleId?: StyleId;
};

function draftFor(previous: V2Draft | null, id: StyleId, photos: V2Reference[]): V2Draft {
  const references = photos.filter(photo => !isP3Style(id) || photo.role === 'anchor').map(({ id, role }) => ({ id, role }));
  if (previous?.styleId === id && JSON.stringify(previous.references) === JSON.stringify(references)) return previous;
  return { styleId: id, references, idempotencyKey: crypto.randomUUID() };
}

async function demoReference() {
  const canvas = document.createElement('canvas');
  canvas.width = 780; canvas.height = 1040;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法准备演示文件，请选择一张非真实人物的测试照片。');
  ctx.fillStyle = '#d6d6cf'; ctx.fillRect(0, 0, 780, 1040);
  ctx.fillStyle = '#3f5249'; ctx.beginPath(); ctx.ellipse(390, 410, 185, 218, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(390, 1040, 310, 370, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#141a16'; ctx.font = '44px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('SYNTHETIC TEST', 390, 92);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  if (!blob) throw new Error('无法准备演示文件，请选择一张非真实人物的测试照片。');
  return new File([blob], 'synthetic-reference.jpg', { type: 'image/jpeg' });
}

function remember(key: string, value: string) {
  try { window.sessionStorage.setItem(key, value); window.dispatchEvent(new Event('benxiang-v2-storage')); return true; } catch { return false; }
}
function read(key: string | null) {
  try { return key ? window.sessionStorage.getItem(key) : null; } catch { return null; }
}
function forget(key: string) {
  try { window.sessionStorage.removeItem(key); window.dispatchEvent(new Event('benxiang-v2-storage')); } catch { /* The prior conservative fence remains. */ }
}
function observeStorage(changed: () => void) {
  window.addEventListener('storage', changed);
  window.addEventListener('benxiang-v2-storage', changed);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener('benxiang-v2-storage', changed);
  };
}
function pendingDraft(raw: string | null): V2Draft | null {
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw) as V2Draft;
    return isV2Style(draft.styleId) && isCreationId(draft.idempotencyKey) && draft.references.length >= 1 && draft.references.length <= 3 &&
      draft.references.every((ref) => isCreationId(ref.id) && (ref.role === 'anchor' || ref.role === 'angle')) &&
      draft.references.filter((ref) => ref.role === 'anchor').length === 1 ? draft : null;
  } catch { return null; }
}

export default function PortraitV2(props: Props) {
  const { styles: catalogue, theme = 'studio', design = false, demo, pilot, signedIn, ownerKey, signInHref, startSessionId, startAssetId, startStyleId } = props;
  const [removed, setRemoved] = useState<StyleId[]>([]);
  const styles = useMemo(() => catalogue.filter(item => !removed.includes(item.id)), [catalogue, removed]);
  const isAuthenticated = signedIn || design;
  const gateway = useMemo<PortraitGateway>(() => design ? makePrototype(styles) : makePortraitGateway(styles, { pilotOwner: pilot && ownerKey || undefined }), [design, styles, pilot, ownerKey]);
  const draftStore = ownerKey && !design ? 'benxiang-v2-draft:' + ownerKey : null;
  const [step, setStep] = useState<Stage>(startSessionId && !design ? 'creation' : startStyleId && !design ? 'upload' : pilot && signedIn && !design ? 'style' : 'home');
  const [filter, setFilter] = useState<'all' | 'female' | 'male'>('all');
  const [selected, setSelected] = useState<StyleId | null>(startStyleId ?? null);
  const [photos, setPhotos] = useState<V2Reference[]>([]);
  const [consent, setConsent] = useState(false);
  const [chargeChecked, setChargeChecked] = useState(false);
  const [creation, setCreation] = useState<V2Creation | null>(null);
  const [capability, setCapability] = useState<GenerationCapability | null>(design ? previewCapability : null);
  const [loading, setLoading] = useState(!!startSessionId && !design && signedIn);
  const [busy, setBusy] = useState('');
  const [issue, setIssue] = useState('');
  const [fileError, setFileError] = useState('');
  const [requiresLogin, setRequiresLogin] = useState(false);
  const [lockedAttempt, setLockedAttempt] = useState(false);
  const interactive = useInteractive();
  const pendingJSON = useSyncExternalStore(observeStorage, () => read(draftStore), () => null);
  const pending = useMemo(() => pendingDraft(pendingJSON), [pendingJSON]);
  const [vote, setVote] = useState<{
    key: string; decision: V2Decision | null; delivery: Delivery | null; state: 'ready' | 'sending' | 'error';
  } | null>(null);
  const [prototypeFeedback, setPrototypeFeedback] = useState<V2Decision | null>(null);
  const [notice, setNotice] = useState('');
  const [trialCheck, setTrialCheck] = useState<{ key: string; remaining?: number; status: 'available' | 'unavailable' | 'unknown' } | null>(null);
  const lock = useRef(false);
  const workingDraft = useRef<V2Draft | null>(null);
  const focusOnStep = useRef(false);

  const assetId = creation?.id === startSessionId ? startAssetId : null;
  const result = assetId ? creation?.results.find((entry) => entry.id === assetId) : creation?.results[0];
  const feedbackKey = ownerKey && result ? 'benxiang-v2-feedback:' + ownerKey + ':' + result.id : null;
  const voteKey = pilot && !design && feedbackKey && creation ? creation.id + ':' + feedbackKey : null;
  const currentVote = voteKey && vote?.key === voteKey ? vote : null;
  const savedFeedback = useSyncExternalStore(observeStorage, () => pilot ? null : read(feedbackKey), () => null);
  const reportedFeedback = design ? prototypeFeedback : pilot ? currentVote?.decision : savedFeedback === 'like' || savedFeedback === 'unlike' ? savedFeedback : null;
  const requestedMissing = !!assetId && !!creation && !result;
  const styleId = creation?.slots.find((slot) => slot.id === result?.slotId)?.styleId ?? creation?.styleIds[0] ?? selected;
  const currentStyle = styles.find((style) => style.id === styleId);
  const activeId = creation?.id;
  const resultId = result?.id;
  const trialKey = step === 'upload' && selected ? 'upload:' + selected : reportedFeedback === 'unlike' ? resultId : null;
  const trialStatus = trialCheck?.key === trialKey ? trialCheck?.status : undefined;
  const uploadReady = !pilot || trialStatus === 'available';
  const anchor = photos.find((photo) => photo.role === 'anchor');
  const slot = creation?.slots.length === 1 ? creation.slots[0] : undefined;
  const state = creation ? creationState(creation, lockedAttempt) : null;
  const availability = feeFor(capability, slot?.styleId);
  const feeKey = creation && ownerKey ? 'benxiang-v2-attempt:' + ownerKey + ':' + creation.id : null;
  const canPay = state === 'ready' && !requestedMissing && !!slot && !!creation && availability.allowed && !lockedAttempt && !requiresLogin;

  function move(stepName: Stage) {
    if (stepName === 'upload') setTrialCheck(null);
    focusOnStep.current = true; setStep(stepName); setIssue(''); setNotice('');
  }
  useEffect(() => {
    if (!focusOnStep.current) return;
    const heading = document.getElementById('bx2-step-title') ?? document.querySelector<HTMLElement>('#bx2-main h1');
    heading?.focus(); window.scrollTo(0, 0);
  }, [step]);

  useEffect(() => {
    if (design || !signedIn || !startSessionId || !isCreationId(startSessionId)) return;
    const abort = new AbortController();
    const fence = ownerKey ? 'benxiang-v2-attempt:' + ownerKey + ':' + startSessionId : null;
    gateway.getCreation(startSessionId, abort.signal).then((snapshot) => {
      if (abort.signal.aborted) return;
      setLockedAttempt(!!read(fence)); setCreation(snapshot.session); setCapability(snapshot.capability);
    }).catch((error: unknown) => {
      if (abort.signal.aborted) return;
      setRequiresLogin(error instanceof GatewayError && error.status === 401);
      setIssue(error instanceof GatewayError ? error.message : '没有读到这次创作。请回到作品库查看。');
    }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [design, gateway, ownerKey, signedIn, startSessionId]);

  useEffect(() => {
    if (design || step !== 'creation' || (state !== 'queued' && state !== 'running') || !activeId || requiresLogin) return;
    const id = activeId, abort = new AbortController();
    const poll = async () => {
      try {
        const snapshot = await gateway.getCreation(id, abort.signal);
        if (!abort.signal.aborted) {
          setCreation((previous) => previous && previous.id === id && previous.updatedAt <= snapshot.session.updatedAt && !(previous.results.length && !snapshot.session.results.length) ? snapshot.session : previous);
          setCapability(snapshot.capability);
        }
      } catch (error) {
        if (!abort.signal.aborted && error instanceof GatewayError && error.status === 401) setRequiresLogin(true);
      }
    };
    const timer = setInterval(() => void poll(), 3500);
    return () => { clearInterval(timer); abort.abort(); };
  }, [design, gateway, step, state, activeId, requiresLogin]);

  useEffect(() => {
    if (!voteKey || !activeId || !resultId || requiresLogin) return;
    const abort = new AbortController();
    const params = new URLSearchParams({ session: activeId, asset: resultId });
    let active = true;
    const timer = setTimeout(() => abort.abort(), 8000);
    void requestFeedback('/api/invite-pilot/feedback?' + params, abort.signal).then(feedback => {
      if (active) setVote({ key: voteKey, state: 'ready', ...feedback });
    }).catch((error: unknown) => {
      if (!active) return;
      if (error instanceof GatewayError && error.status === 401) { setRequiresLogin(true); setIssue(error.message); return; }
      setVote({ key: voteKey, state: 'error', decision: null, delivery: null });
    }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); abort.abort(); };
  }, [activeId, resultId, voteKey, requiresLogin]);

  useEffect(() => {
    if (!pilot || !trialKey || !isV2Style(styleId) || requiresLogin || !signedIn) return;
    const abort = new AbortController();
    const timeout = setTimeout(() => {
      abort.abort();
      setTrialCheck({ key: trialKey, status: 'unknown' });
    }, 10000);
    void fetch('/api/invite-pilot/auth?style=' + styleId, { signal: abort.signal, cache: 'no-store',
      headers: ownerKey ? { 'X-Portrait-Owner': ownerKey } : undefined })
      .then((response) => {
        if (response.status === 401 && !abort.signal.aborted) { recheckPilotOwner(); setRequiresLogin(true); }
        return response.ok ? response.json() : null;
      })
      .then((reply) => {
        if (abort.signal.aborted) return;
        const available = reply && typeof reply === 'object' && 'available' in reply ? reply.available : undefined;
        const status = available === true ? 'available' : available === false ? 'unavailable' : 'unknown';
        const remaining = reply && typeof reply === 'object' && 'remaining' in reply ? reply.remaining : null;
        setTrialCheck({ key: trialKey, status, remaining: typeof remaining === 'number' && Number.isSafeInteger(remaining) && remaining >= 0 ? remaining : undefined });
      }).catch(() => {
        if (!abort.signal.aborted) setTrialCheck({ key: trialKey, status: 'unknown' });
      }).finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); abort.abort(); };
  }, [pilot, trialKey, requiresLogin, signedIn, styleId, ownerKey]);

  async function perform(label: string, operation: () => Promise<void>, area: 'general' | 'file' = 'general') {
    if (lock.current) return;
    lock.current = true; setBusy(label); setIssue(''); setNotice('');
    if (area === 'file') setFileError('');
    try { await operation(); }
    catch (error: unknown) {
      if (error instanceof GatewayError && error.status === 401) setRequiresLogin(true);
      const message = error instanceof GatewayError ? error.message : '这一步暂时没有完成。请核对页面上的记录。';
      if (area === 'file') setFileError(message); else setIssue(message);
    } finally { lock.current = false; setBusy(''); }
  }

  function choose(id?: StyleId) {
    if (id) { setSelected(id); setFilter('all'); }
    move('style');
  }

  async function upload(file: File | undefined, role: V2Reference['role']) {
    if (!file || !uploadReady || !isAuthenticated || requiresLogin || !consent || pending || lock.current) return;
    const check = fileIssue(file);
    if (check) { setFileError(check); return; }
    if (role === 'angle' && photos.filter((item) => item.role === 'angle').length >= 2) { setFileError('最多添加两张辅助照。'); return; }
    await perform('正在上传照片…', async () => {
      const saved = { ...await gateway.uploadReferences(file), role };
      // A changed anchor can be a different person. Keep old uploads, but never carry their angles into this draft.
      setPhotos((previous) => role === 'anchor' ? [saved] : [...previous, saved]);
      setNotice(role === 'anchor' ? (photos.some((item) => item.role === 'angle') ? '主照已更换，本次辅助照已清空。' : '主照已上传。') : '辅助照已上传。');
    }, 'file');
  }

  async function persist(draft: V2Draft) {
    if (draftStore) {
      if (!remember(draftStore, JSON.stringify(draft))) throw new GatewayError(0, '浏览器无法保存本次提交记录，暂不能创建。');
    }
    let session: V2Creation;
    try {
      session = await gateway.createCreation(draft);
    } catch (error) {
      if (pilot && error instanceof GatewayError && (error.status === 410 ||
        (error.status === 400 && !styles.some(item => item.id === draft.styleId)))) {
        if (draftStore) forget(draftStore);
        workingDraft.current = null;
        setRemoved(previous => [...previous, draft.styleId]);
        setSelected(null);
        setFilter('all');
        move('style');
        setIssue('这款已下架，请另选一款。');
        return;
      }
      // The original create API returns 400 only before saving. For every
      // ambiguous outcome keep exactly the same draft and key for reconciliation.
      if (error instanceof GatewayError && error.status === 400) {
        if (draftStore) forget(draftStore);
        workingDraft.current = null;
        setPhotos([]);
        throw new GatewayError(400, '这次未创建。请重新上传正面主照，再继续。');
      }
      throw error;
    }
    setCreation(session);
    if (!design) {
      const url = new URL(window.location.href);
      url.searchParams.set('session', session.id); url.searchParams.delete('asset'); url.searchParams.delete('style'); window.history.replaceState(window.history.state, '', url);
    }
    if (draftStore) forget(draftStore);
    setChargeChecked(false); setLockedAttempt(false); setCapability(design ? previewCapability : null);
    move('creation');
    const snapshot = await gateway.getCreation(session.id);
    setCreation(snapshot.session); setCapability(snapshot.capability);
  }

  async function proceed() {
    if (!uploadReady || !isAuthenticated || requiresLogin || !consent || !selected || !photos.some((item) => item.role === 'anchor') || pending) return;
    workingDraft.current = draftFor(workingDraft.current, selected, photos);
    const draft = workingDraft.current;
    await perform('正在保存创作…', async () => persist(draft));
  }

  async function start() {
    if (!canPay || !chargeChecked || !creation || !slot || availability.max === null || lock.current) return;
    const sessionId = creation.id, slotId = slot.id, max = availability.max;
    await perform('正在提交生成…', async () => {
      if (!design && (!feeKey || !remember(feeKey, 'checked'))) throw new GatewayError(0, '浏览器无法保存本次确认，暂未生成。');
      setChargeChecked(false); setLockedAttempt(true);
      try {
        setCreation(await gateway.confirmAndExecute(sessionId, slotId, max, setCreation));
      } catch (error) {
        if (error instanceof GatewayError && !error.uncertain && error.status >= 400 && error.status < 500 && error.status !== 409) {
          if (feeKey) forget(feeKey);
          setLockedAttempt(false);
        }
        throw error;
      }
    });
  }

  function removeReference(photo: V2Reference) {
    if (lock.current) return;
    setPhotos((previous) => photo.role === 'anchor' ? [] : previous.filter((item) => item.id !== photo.id));
    if (photo.role === 'anchor' && photos.some((item) => item.role === 'angle')) setNotice('主照已移除，本次辅助照已清空。');
  }

  function reset() {
    if (lock.current) return;
    workingDraft.current = null; setCreation(null); setCapability(design ? previewCapability : null); setPhotos([]); setSelected(null); setConsent(false);
    setChargeChecked(false); setLockedAttempt(false); setFileError(''); setPrototypeFeedback(null);
    if (!design) {
      const url = new URL(window.location.href); url.searchParams.delete('session'); url.searchParams.delete('asset'); url.searchParams.delete('style');
      window.history.replaceState(window.history.state, '', url);
    }
    setTrialCheck(null); setFilter('all');
    move(pilot ? 'style' : 'home');
  }

  async function checkSaved() {
    if (!creation || requiresLogin) return;
    const id = creation.id;
    await perform('正在核对已有记录…', async () => {
      const first = await gateway.getCreation(id);
      setCreation(first.session); setCapability(first.capability); setChargeChecked(false);
      const currentSlot = first.session.slots.length === 1 ? first.session.slots[0] : undefined;
      if (lockedAttempt && feeKey && first.session.status === 'ready' && !first.session.results.length &&
        currentSlot?.status === 'ready' && !currentSlot.attemptId && !first.session.costs.length) {
        // The server's original single-slot admission still admits only one
        // attempt if the interrupted request arrives later. Never retry here.
        forget(feeKey); setLockedAttempt(false);
        setNotice(pilot ? '还没查到生成记录。请先查看我的作品，避免重复生成。' : '暂未查到生成记录。你可以重新确认费用，再手动提交这一张。');
        return;
      }
      if (!first.session.results.length && currentSlot?.status === 'needs_reconciliation') {
        try { await gateway.recoverCreation(id, currentSlot.id, setCreation); }
        catch (error) {
          if (!(error instanceof GatewayError) || !error.uncertain || error.status !== 0) throw error;
        }
        const verified = await gateway.getCreation(id);
        setCreation(verified.session); setCapability(verified.capability);
        setNotice(verified.session.results.length ? '已找到保存的照片，没有重新生成。' : '还未找到已保存的照片。这次核对没有重新生成。');
        return;
      }
      setNotice('已查看这条记录，未重新生成。');
    });
  }

  function feedback(decision: V2Decision) {
    if (!result || requiresLogin) return;
    if (design) { setPrototypeFeedback(decision); return; }
    if (pilot) {
      if (!voteKey || !currentVote || currentVote.decision || currentVote.state === 'sending') return;
      setVote({ ...currentVote, state: 'sending' });
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 8000);
      void requestFeedback('/api/invite-pilot/feedback', abort.signal, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeId, assetId: result.id, decision }),
      }).then(saved => {
        setVote(prev => prev?.key === voteKey ? { ...prev, state: 'ready', decision: saved.decision } : prev);
      }).catch((error: unknown) => {
        if (error instanceof GatewayError && error.status === 401) { setRequiresLogin(true); setIssue(error.message); return; }
        setVote(prev => prev?.key === voteKey ? { ...prev, state: 'error' } : prev);
      }).finally(() => clearTimeout(timer));
      return;
    }
    if (!feedbackKey || !remember(feedbackKey, decision)) setIssue('浏览器暂时无法保存这次反馈，你仍然可以下载作品。');
  }

  const loginDestination = creation
    ? '/experience-v2?session=' + creation.id + (assetId ? '&asset=' + assetId : '')
    : step === 'upload' && selected ? '/experience-v2?style=' + selected : null;
  const activeLogin = loginDestination ? (pilot ? '/experience-v2/invite' : '/signin-with-chatgpt') + '?return_to=' + encodeURIComponent(loginDestination) : signInHref;
  const login = <a href={activeLogin} className="bx2-primary">{requiresLogin ? '重新登录' : '登录后上传'}</a>;
  return <Frame theme={theme} step={step === "creation" && result ? "result" : step} design={design} demo={demo} pilot={pilot}>
    {pending && !creation && <aside className="bx2-pane"><h2>上次提交还没确认</h2><p>核对同一条请求，不会创作第二张。</p>
      {requiresLogin ? login : <button type="button" className="bx2-secondary" disabled={!!busy} onClick={() => void perform('正在核对提交…', async () => persist(pending))}>核对上次提交</button>}
    </aside>}
    {issue && <div className="bx2-alert" role="alert">{issue}</div>}
    {requiresLogin && step === 'creation' && <div className="bx2-status">{login}</div>}
    {step === 'home' && <Home theme={theme} styles={gateway.listStyles()} choose={choose} />}
    {step === 'style' && <section>
      {pilot && !styles.length ? <><StageTitle title="暂时没有可选的风格">已保存的作品仍可查看和下载。</StageTitle>
        <a href="/experience-v2/works" className="bx2-primary">查看我的作品</a></> : <>
      <StageTitle title="选一个摄影风格">每次只创作一张。样片展示风格，与上传的本人照片分开。</StageTitle>
      <div className="bx2-filters" role="group" aria-label="风格筛选">
        {([['all', pilot ? '全部 ' + styles.length + ' 款' : '全部六款'], ['female', '女款示范'], ['male', '男款示范']] as const).map(([key, label]) =>
          <button disabled={pilot && !interactive} type="button" key={key} aria-pressed={filter === key} onClick={() => {
            setFilter(key);
            if (key !== 'all' && currentStyle?.audience !== key) setSelected(null);
          }}>{label}</button>)}
      </div>
      <fieldset disabled={pilot && !interactive} className="bx2-fieldset"><legend className="sr-only">选择一款</legend><StyleChoice styles={styles.filter((item) => filter === 'all' || item.audience === filter)} selected={selected} onSelect={setSelected} /></fieldset>
      <div className="bx2-actions">{pilot ? <a href="/" className="bx2-back">返回首页</a> : <button type="button" className="bx2-back" onClick={() => move('home')}>返回首页</button>}<p>{selected ? '已选：' + styles.find((item) => item.id === selected)?.name : '请选择一款'}</p><button type="button" className="bx2-primary" disabled={!selected || !!pending} onClick={() => move('upload')}>继续上传</button></div></>}
    </section>}
    {step === 'upload' && <section className={pilot ? "bx2-flow bx2-upload-studio" : "bx2-flow"}>
      <StageTitle title="上传一张清楚的正面照">{pilot ? '面向窗户拍，双眼看镜头，脸两边都要亮。想保留眼镜就戴着拍。' : '脸部清楚、光线均匀即可。侧面照可选。'}</StageTitle>
      {pilot && trialCheck?.key === trialKey && trialCheck?.remaining !== undefined && <p className="bx2-trial-count">剩余 {trialCheck.remaining} 次试用机会</p>}
      <div className="bx2-layout">
        <div className={pilot ? "bx2-pane bx2-pilot-photo-pane" : "bx2-pane"}>
          {!pilot && <h2>主照</h2>}
          {!isAuthenticated || requiresLogin ? <><p>请登录以私密保存照片和作品。</p>{login}</> : !uploadReady ? <div role="status">
            {trialStatus === 'unavailable' ? <p>暂时不能生成。你可以先查看已有作品，或联系邀请人。</p>
              : trialStatus === 'unknown' ? <p>暂时无法确认试用次数。请稍后重新选款。</p> : <p>正在确认试用次数…</p>}
            {trialStatus && <a className="bx2-secondary" href="/experience-v2/works">查看我的作品</a>}
          </div> : <>
            <label className="bx2-check"><input type="checkbox" checked={consent} disabled={!!busy || !!pending} onChange={(e) => setConsent(e.target.checked)} /><span>{design ? '我确认只使用非真实人物的演示文件。' : '我有权使用这些照片，照片中的本人同意将照片用于本次肖像创作。'}</span></label>
            {pilot && anchor && <figure className="bx2-anchor-preview">
              <img src={anchor.url} alt="已选的正面主照" />
              <figcaption><span>主照已上传，向下确认生成</span><button type="button" className="bx2-quiet" disabled={!!busy || !!pending} onClick={() => removeReference(anchor)}>移除主照</button></figcaption>
            </figure>}
            <div className={pilot ? "bx2-upload bx2-pilot-photo-picker" : "bx2-upload"}>
              <label htmlFor="bx2-photo">{pilot && <span className="bx2-picker-mark" aria-hidden="true">+</span>}{pilot && anchor ? '换一张正面照' : '选择正面主照'}</label><input id="bx2-photo" type="file" name="portrait-anchor" accept={acceptedTypes} aria-describedby={fileError ? "bx2-photo-guide bx2-photo-error" : "bx2-photo-guide"} aria-invalid={!!fileError} disabled={!consent || !!busy || !!pending} onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload(file, 'anchor'); }} /><p id="bx2-photo-guide">JPG、PNG 或 WebP，单张不超过 10&nbsp;MB。{(design || demo) && '演示请勿上传真人照片。'}</p></div>
            {(design || demo) && <button type="button" className="bx2-quiet" disabled={!consent || !!busy || !!pending} onClick={() => void demoReference().then((file) => upload(file, 'anchor')).catch(() => setFileError('演示文件暂不可用，请选择非真实人物的测试图片。'))}>使用演示照片</button>}
            {fileError && <p className="bx2-alert" id="bx2-photo-error" role="alert">{fileError}</p>}
            {!isP3Style(styleId) && photos.some((photo) => !pilot || photo.role === 'angle') && <ul className="bx2-reference-list">{photos.filter((photo) => !pilot || photo.role === 'angle').map((photo) => <li key={photo.id}><img src={photo.url} width={42} height={52} alt="" loading="lazy" /><span>{photo.role === 'anchor' ? '正面主照' : '辅助照'}：{photo.name}</span><button type="button" className="bx2-quiet" disabled={!!busy || !!pending} aria-label={'移除' + photo.name} onClick={() => removeReference(photo)}>移除</button></li>)}</ul>}
            {!isP3Style(styleId) && <details><summary>添加辅助照（可选）</summary><div className="bx2-upload"><label htmlFor="bx2-extra">选择同一人的辅助照片</label><input id="bx2-extra" type="file" name="portrait-angle" accept={acceptedTypes} disabled={!consent || !photos.some((photo) => photo.role === 'anchor') || photos.length >= 3 || !!busy || !!pending} onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload(file, 'angle'); }} /><p>先上传正面主照，再选同一人的照片。更换或移除主照会清空本次的辅助照。</p></div></details>}
            {!design && <p className="bx2-caption">移除只会把照片从本次创作拿掉。管理已保存照片，请前往<a href={pilot ? "/experience-v2/invite" : "/studio/archive"}>{pilot ? "我的账号" : "原工作台"}</a>。</p>}
          </>}
        </div>
        {currentStyle && <figure className="bx2-style-proof"><Portrait style={currentStyle} /><figcaption><strong>{currentStyle.name}</strong>已选风格示范</figcaption></figure>}
      </div>
      <div className="bx2-actions"><button type="button" className="bx2-back" onClick={() => move('style')} disabled={!!busy || !!pending}>返回选款</button>
        {isAuthenticated && !requiresLogin && uploadReady && <button type="button" className="bx2-primary" disabled={!consent || !photos.some((item) => item.role === 'anchor') || !!busy || !!pending} onClick={() => void proceed()}>{pilot ? '继续确认生成' : '继续到费用确认'}</button>}</div>
    </section>}
    {step === 'creation' && <section className="bx2-flow">
      <StageTitle title={result ? '你的肖像已保存' : state === 'ready' && !requestedMissing ? (pilot ? '确认生成一张肖像' : '确认费用，再开始生成') : '查看创作进度'}>{currentStyle?.name ?? '本相肖像创作'}</StageTitle>
      {!isAuthenticated && !requiresLogin && login}
      {loading && <p className="bx2-status" role="status">正在查看已保存的创作…</p>}
      {requestedMissing && !requiresLogin && <div className="bx2-pane"><p>这张作品不在当前记录中，请返回作品库查看。</p><a className="bx2-primary" href="/experience-v2/works">返回我的作品</a></div>}
      {creation && !requiresLogin && !requestedMissing && state && (result ? <div className="bx2-result-layout">
        <figure className="bx2-result-figure"><img className="bx2-result-img" src={result.url} width={1344} height={1792} alt="本次已保存的肖像" /><figcaption>{design ? '设计预览：此图是风格示范。' : demo ? '模拟结果：只用于验证流程，未生成真人肖像。' : '这张肖像已私密保存。'}</figcaption></figure>
        <div className="bx2-result-controls">
          {!pilot && <p>{statusCopy.saved.text}</p>}
          <a className="bx2-primary" href={gateway.downloadAsset(result)} download onClick={(event) => {
            if (design) return;
            event.preventDefault();
            void perform('正在下载…', () => savePortraitDownload(gateway.downloadAsset(result)));
          }}>{pilot ? '下载原图' : '下载这张照片'}</a>
          {pilot && <p className="bx2-caption">微信里下载不了？在手机浏览器打开本相，登录原账号，从「我的作品」下载。</p>}
          {!design && !pilot && <a className="bx2-secondary" href="/experience-v2/works">返回我的作品</a>}
          {!pilot && creation.slots.length > 1 && <a className="bx2-secondary" href={'/experience?v=D&session=' + creation.id}>在原工作台查看整组</a>}
          <div className="bx2-pane"><h2>这张像你吗？</h2>
            <p className="bx2-caption">{voteKey ? '每张可评一次。管理员能看到你的账号和两种评价各有几次。评价不附照片，不扣次数。' : '反馈保存在当前浏览器会话。'}</p>
            {!requiresLogin && currentVote?.state === 'error' && <p role="alert">暂时无法确认反馈。可以再点一次，评价不影响下载。</p>}
            {requiresLogin ? null : voteKey && (!currentVote || currentVote.state === 'sending') ? <p role="status">{currentVote ? '正在提交反馈…' : '正在读取反馈…'}</p> :
            reportedFeedback ? <p role="status">已记录：{reportedFeedback === 'like' ? '像我' : pilot ? '不像我' : '不太像我'}。</p> :
              <div className="bx2-filters"><button type="button" disabled={!!busy} onClick={() => feedback('like')}>像我</button><button type="button" disabled={!!busy} onClick={() => feedback('unlike')}>{pilot ? '不像我' : '不太像我'}</button></div>}
            {pilot && reportedFeedback === 'unlike' && <>
              <p>下次可以选一张光线均匀、眼睛看向镜头的正面照。这张作品会保留。</p>
              {trialStatus === 'available' && currentStyle
                ? <a className="bx2-secondary" href={'/experience-v2?style=' + currentStyle.id}>换张照片再试</a>
                : <p role="status">{trialStatus === 'unavailable' ? '暂时不能生成。你可以先下载这张。' : trialStatus === 'unknown' ? '暂时无法查看试用次数，可以刷新后再看。' : '正在查看试用次数…'}</p>}
            </>}
          </div>
          {pilot && currentVote && !requiresLogin && <DeliveryFeedback key={result.id}
            sessionId={creation.id} assetId={result.id} initial={currentVote.delivery} />}
          {pilot && <a className="bx2-quiet" href="/experience-v2/works">返回我的作品</a>}
          {creation.costs.length > 0 && <p className="bx2-caption">{pilot
            ? '本次已使用 1 次试用机会。'
            : (demo || design ? '演练记录：预留 ' : '已预留 ') +
              money(creation.costs.reduce((total, cost) => total + cost.reservedMicro, 0)) +
              (demo || design ? '，未产生实际扣费。' : '；实际账单未核对。')}</p>}
        </div>
      </div> : <div className="bx2-pane">
        <h2 aria-live="polite">{statusCopy[state].title}</h2><p>{(pilot && state === 'ready') ? '本次使用 1 次试用机会。免费，无需付款。' : statusCopy[state].text}</p>
        {!pilot && state === 'ready' && !slot && <p>这是旧版创作，可以在<a href={'/experience?v=D&session=' + creation.id}>原工作台</a>查看完整任务。</p>}
        {state === 'ready' && slot && <>
          {!pilot && availability.max !== null && <><p>本次最高预留</p><p className="bx2-fee">{money(availability.max)}</p><p>{design || demo ? '演示额度，不会扣费。' : '预留用于控制生成费用，实际金额另行核对。'}</p></>}
          {!availability.allowed && <p role="status">{pilot ? '暂时不能生成。请查看已有作品或联系邀请人。' : availability.reason}</p>}
          {canPay && <label className="bx2-check"><input type="checkbox" checked={chargeChecked} disabled={!!busy} onChange={(e) => setChargeChecked(e.target.checked)} /><span>{pilot ? '我确认仅生成一张。' : '我确认仅生成一张，最高预留 ' + money(availability.max ?? 0) + '。'}</span></label>}
          <button type="button" className="bx2-primary" disabled={!canPay || !chargeChecked || !!busy} onClick={() => void start()}>确认并生成一张</button>
        </>}
        {state !== 'ready' && <button type="button" className="bx2-secondary" disabled={!!busy} onClick={() => void checkSaved()}>核对已有结果</button>}
        {!pilot && creation.costs.length > 0 && <p>已预留 {money(creation.costs.reduce((total, cost) => total + cost.reservedMicro, 0))}；实际账单未核对。</p>}
      </div>)}
      <div className="bx2-actions"><button type="button" className="bx2-back" disabled={!!busy || loading} onClick={reset}>{design ? '返回首页' : '另选一个风格'}</button></div>
    </section>}
    {(notice || busy) && <p className="bx2-status" role="status">{busy || notice}</p>}
  </Frame>;
}
