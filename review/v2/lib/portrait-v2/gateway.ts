import { recheckPilotOwner } from './pilot-session';
import { normalizePortraitUpload } from '../upload-normalization';
import type { GenerationCapability, GenerationCost } from '../creation-contract';
import {
  creationState, fileIssue, GatewayError, isCreationId, isV2Style,
  type PortraitGateway, type V2Creation, type V2Result, type V2Style, type V2Work,
} from './contract';

const consentVersion = 'portrait-consent-v1';
const chargeConsentVersion = 'model-charge-v1';
const maxChargeMicro = 1000000;
type Row = Record<string, unknown>;
const row = (data: unknown): Row | null => typeof data === 'object' && data !== null && !Array.isArray(data) ? data as Row : null;
const list = (data: unknown): unknown[] => Array.isArray(data) ? data : [];
const str = (data: unknown) => typeof data === 'string' ? data : '';
const iso = (data: unknown) => typeof data === 'string' && Number.isFinite(Date.parse(data)) ? data : '';
const assetPath = (id: string) => '/api/assets/' + id;
const creationPath = (id: string) => '/api/creations/' + id;
const readonlyQuery = '?readonly=1';
const statusText: Record<number, string> = {
  400: '这项信息没有通过检查，请重新核对照片或选款。',
  401: '登录已失效，请重新登录。已有记录会保留。',
  403: '当前账号无法执行这项操作。',
  404: '找不到这条记录，或当前账号未获许可。',
  410: '这款已下架，请另选一款。',
  409: '这条记录的状态已有变化，请先核对已有结果。',
  413: '照片太大，请选择 10 MB 以内的文件。',
  429: '当前请求太多，请稍后查看已有记录。',
  503: '服务暂不可用。请先核对记录。',
};

const downloadTypes: Record<string,string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export async function savePortraitDownload(path: string) {
  const id=path.slice('/api/assets/'.length,-'?download=1'.length);
  if(!isCreationId(id)||path!==assetPath(id)+'?download=1')throw new GatewayError(400,'作品标识无效。');
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
  let photo:Blob, extension:string;
  try {
    const response=await fetch(path,{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
    if(!response.ok)throw new GatewayError(response.status,statusText[response.status]??'暂时无法下载这张作品。');
    extension=downloadTypes[response.headers.get('content-type')??'']??'';
    if(!extension)throw new GatewayError(502,'下载未返回照片，请重新查看作品。');
    photo=await response.blob();
    if(!photo.size||photo.size>10*1024*1024)throw new GatewayError(502,'未能读取完整照片，请重新查看作品。');
  } catch(error) {
    if(error instanceof GatewayError)throw error;
    throw new GatewayError(0,'下载未完成，请检查网络后再试。');
  } finally { clearTimeout(timeout); }
  const url=URL.createObjectURL(photo),link=document.createElement('a');
  link.href=url;link.download='portrait.'+extension;
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function toResult(value: unknown): V2Result | null {
  const r = row(value);
  if (!r || !isCreationId(r.id) || r.url !== assetPath(r.id)) return null;
  return { id: r.id, url: assetPath(r.id), slotId: isCreationId(r.slotId) ? r.slotId : null, qa: str(r.qa) };
}
function toSession(value: unknown): V2Creation {
  const session = row(value);
  if (!session || !isCreationId(session.id) || !Array.isArray(session.slots) || !Array.isArray(session.results) || !Array.isArray(session.styleIds)) throw new GatewayError(502, '暂未收到有效创作记录。');
  const slots = session.slots.flatMap((value) => {
    const s = row(value);
    return s && isCreationId(s.id) ? [{ id: s.id, styleId: str(s.styleId), status: str(s.status), attemptId: isCreationId(s.attemptId) ? s.attemptId : null }] : [];
  });
  const results = session.results.flatMap((item) => { const valid = toResult(item); return valid ? [valid] : []; });
  if (slots.length !== session.slots.length || results.length !== session.results.length) throw new GatewayError(502, '暂未收到完整创作记录。');
  const costs = list(session.costs).flatMap<GenerationCost>((v) => {
    const c = row(v);
    if (c?.currency !== 'CNY' || !isCreationId(c.slotId) || !isCreationId(c.attemptId) || typeof c.reservedMicro !== 'number' || !Number.isSafeInteger(c.reservedMicro) || c.reservedMicro < 0) return [];
    return [{ slotId: c.slotId, attemptId: c.attemptId, reservedMicro: c.reservedMicro, currency: 'CNY', actualMicro: null, estimatedMicro: null, status: c.reservedMicro ? 'unknown' : 'not-called' }];
  });
  return { id: session.id, slots, results, costs, status: str(session.status), styleIds: session.styleIds.map(str), createdAt: iso(session.createdAt), updatedAt: iso(session.updatedAt) };
}
function toCapability(value: unknown): GenerationCapability {
  const c = row(value), b = row(c?.budget);
  const eligible = Array.isArray(c?.eligibleStyleIds) ? c.eligibleStyleIds.filter(isV2Style) : undefined;
  const budget = b?.currency === 'CNY' && b.perCallMicro === maxChargeMicro &&
    [b.remainingMicro, b.reservedMicro, b.limitMicro].every((entry) => Number.isSafeInteger(entry) && Number(entry) >= 0)
    ? { currency: 'CNY' as const, perCallMicro: maxChargeMicro, remainingMicro: Number(b.remainingMicro), reservedMicro: Number(b.reservedMicro), limitMicro: Number(b.limitMicro) } : undefined;
  const configured = c?.configured === true && c.executionMode === 'server-stream-v1' && c.requiresChargeConsent === true && !!budget;
  return { configured, model: null, mode: configured ? 'api-ready' : 'disabled', message: '', budget, eligibleStyleIds: eligible, ...(configured ? { executionMode: 'server-stream-v1' as const, requiresChargeConsent: true } : {}) };
}

type Options = { pilotOwner?: string; send?: typeof fetch; normalize?: (file: File) => Promise<File> };
export function makePortraitGateway(styles: readonly V2Style[], options: Options = {}): PortraitGateway {
  const send = options.send ?? ((...args) => fetch(...args));
  const normalize = options.normalize ?? normalizePortraitUpload;
  const styleLabel = (id: string) => styles.find((style) => style.id === id)?.name ?? '历史作品';
  const needId = (id: unknown, kind = '创作') => {
    if (!isCreationId(id)) throw new GatewayError(400, kind + '标识无效。');
    return id;
  };
  async function request(path: string, init: RequestInit = {}, accept = 'application/json', uncertainOnNetwork = false) {
    let response: Response;
    try {
      const headers = new Headers(init.headers); headers.set('Accept', accept);
      if (options.pilotOwner) headers.set('X-Portrait-Owner', options.pilotOwner);
      response = await send(path, { method: 'GET', ...init, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    } catch {
      throw new GatewayError(0, uncertainOnNetwork ? '连接已中断，暂不能确认结果。请先核对已有记录。' : '没有连上工作室。请检查连接后再查看。', uncertainOnNetwork);
    }
    if (options.pilotOwner && response.status === 401) recheckPilotOwner();
    if (!response.ok) throw new GatewayError(response.status, statusText[response.status] ?? '暂时不能完成这项操作，请核对记录。', uncertainOnNetwork && (response.status >= 500 || response.status === 409));
    return response;
  }
  async function json(path: string, init?: RequestInit) {
    const response = await request(path, init);
    if (!response.headers.get('content-type')?.startsWith('application/json')) throw new GatewayError(502, '工作室没有返回有效记录。');
    try {
      const value = row(await response.json());
      if (!value) throw new Error();
      return value;
    } catch { throw new GatewayError(502, '工作室没有返回有效记录。'); }
  }
  const post = (body: unknown): RequestInit => ({
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const idMatches = (value: unknown, expected: string) => {
    const parsed = toSession(value);
    if (parsed.id !== expected) throw new GatewayError(502, '收到的记录与这次创作不一致。');
    return parsed;
  };
  async function execute(id: string, payload: unknown, update: (session: V2Creation) => void, recovery = false) {
    const response = await request(creationPath(needId(id)) + '/execute', post(payload), 'text/event-stream', true);
    const unknown = () => new GatewayError(0, recovery ? '还没有核对到已保存的照片，这次没有重新生成。' : '本次结果还需核对，系统不会自动重新生成。', true);
    if (!response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) throw unknown();
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '';
    let notStarted: GatewayError | undefined;
    let conflictingEvidence = false;
    try {
      for (;;) {
        const next = await reader.read();
        buffer += next.done ? decoder.decode() : decoder.decode(next.value, { stream: true });
        for (;;) {
          const divider = /\r?\n\r?\n/.exec(buffer);
          if (!divider) break;
          const block = buffer.slice(0, divider.index);
          buffer = buffer.slice(divider.index + divider[0].length);
          if (block.length > 1024 * 1024) throw unknown();
          const raw = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).replace(/^ /, '')).join('\n');
          if (!raw) continue;
          const event = row(JSON.parse(raw));
          if (event?.type === 'session' || event?.type === 'done') {
            const state = idMatches(event.session, id); update(state);
            const costs = row(event.session)?.costs;
            if (state.results.length || !['ready', 'queued'].includes(state.status) ||
                state.slots.some(slot => !['ready', 'queued'].includes(slot.status)) ||
                (costs !== undefined && (!Array.isArray(costs) || costs.some(value => row(value)?.reservedMicro !== 0)))) {
              conflictingEvidence = true;
            }
            if (event.type === 'done') {
              if (!state.results.length) throw unknown();
              return state;
            }
          } else if (event?.type === 'not-started' && options.pilotOwner && !recovery) {
            const state = idMatches(event.session, id);
            const rawSession = row(event.session);
            const costs = rawSession?.costs;
            if (conflictingEvidence || row(list(rawSession?.slots)[0])?.attemptId !== null ||
                (costs !== undefined && (!Array.isArray(costs) || costs.length)) ||
                state.status !== 'ready' || state.slots.length !== 1 || state.slots[0].id !== row(payload)?.slotId ||
                state.slots[0].attemptId || state.slots[0].status !== 'ready' || state.results.length || state.costs.length) throw unknown();
            update(state);
            notStarted = new GatewayError(429, '这次没有开始，也没扣次数。照片已保留，稍后请重新勾选并确认。');
            throw notStarted;
          } else if (event?.type === 'error') throw unknown();
          else if (event?.type === 'cost') conflictingEvidence = true;
          else throw unknown();
        }
        if (buffer.length > 1024 * 1024 || next.done) throw unknown();
      }
    } catch { throw notStarted ?? unknown(); }
    finally { try { await reader.cancel(); } catch { /* Preserve the primary result or failure. */ } reader.releaseLock(); }
  }

  return {
    listStyles: () => styles,
    async uploadReferences(file) {
      const issue = fileIssue(file);
      if (issue) throw new GatewayError(400, issue);
      let normalized: File;
      try { normalized = await normalize(file); } catch { throw new GatewayError(400, '照片无法读取，请换一张清楚的 JPG、PNG 或 WebP 文件。'); }
      const data = new FormData();
      data.append('file', normalized); data.append('consentVersion', consentVersion);
      const response = row((await json('/api/studio', { method: 'POST', body: data })).photo);
      if (!response || !isCreationId(response.id) || response.url !== assetPath(response.id)) throw new GatewayError(502, '未收到照片保存确认。');
      return { id: response.id, name: str(response.name) || file.name, url: assetPath(response.id), role: 'angle' };
    },
    async createCreation(draft) {
      if (!isV2Style(draft.styleId) || !styles.some((style) => style.id === draft.styleId)) throw new GatewayError(400, '请选择一款有效的摄影风格。');
      if (!isCreationId(draft.idempotencyKey)) throw new GatewayError(400, '提交记录无效，请重新选择。');
      const { references } = draft;
      if (references.length < 1 || references.length > 3 || references.filter((item) => item.role === 'anchor').length !== 1 ||
        new Set(references.map((item) => item.id)).size !== references.length ||
        references.some((item) => !isCreationId(item.id) || (item.role !== 'anchor' && item.role !== 'angle'))) throw new GatewayError(400, '请选择一张本人主照，辅助照最多两张。');
      const ordered = [...references.filter((item) => item.role === 'anchor'), ...references.filter((item) => item.role === 'angle')].map(({ role, id }) => ({ role, id }));
      return toSession((await json('/api/creations', post({ variant: 'A', styleIds: [draft.styleId], countPerStyle: 1, idempotencyKey: draft.idempotencyKey, consentVersion, references: ordered }))).session);
    },
    async getCreation(id, signal) {
      const response = await json(creationPath(needId(id)) + readonlyQuery, { signal });
      return { session: idMatches(response.session, id), capability: toCapability(response.capability) };
    },
    async confirmAndExecute(id, slotId, maxCostMicro, update) {
      if (maxCostMicro !== maxChargeMicro) throw new GatewayError(400, '请核对本次费用上限。');
      return execute(id, { slotId: needId(slotId, '位置'), chargeConsentVersion, maxCostMicro }, update);
    },
    async recoverCreation(id, slotId, update) {
      return execute(id, { slotId: needId(slotId, '位置'), recoverOnly: true }, update, true);
    },
    async listWorks(signal) {
      const [creations, archive] = await Promise.all([
        json('/api/creations' + readonlyQuery + (options.pilotOwner ? '&library=1' : ''), { signal }),
        options.pilotOwner ? { jobs: [] } : json('/api/studio' + readonlyQuery, { signal }),
      ]);
      const sessions = list(creations.sessions).map(toSession);
      const byId = new Map<string, V2Work>();
      for (const session of sessions) for (const result of session.results) {
        byId.set(result.id, { ...result, label: styleLabel(session.slots.find((slot) => slot.id === result.slotId)?.styleId ?? session.styleIds[0]), sessionId: session.id, createdAt: session.createdAt });
      }
      for (const value of list(options.pilotOwner ? creations.jobs : archive.jobs)) {
        const job = row(value);
        if (!job || !isCreationId(job.id)) continue;
        for (const value of list(job.results)) {
          const result = toResult(value);
          if (result && !byId.has(result.id)) byId.set(result.id, { ...result, label: styleLabel(str(job.style_id)), sessionId: null, createdAt: iso(job.created_at) });
        }
      }
      const works = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { works, pending: sessions.filter((session) => creationState(session, false) !== 'saved') };
    },
    downloadAsset(asset) {
      return assetPath(needId(asset.id, '作品')) + '?download=1';
    },
  };
}
