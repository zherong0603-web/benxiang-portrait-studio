import type { GenerationCapability, GenerationCost } from '../creation-contract';

export const styleIds = ['F02', 'F01', 'F04', 'M03', 'M02', 'M01'] as const;
export const p3Ids = ['M14','B3','C5','M4','M15','M23','F2','03A','B1','F1','C2'] as const;
export type StyleId = (typeof styleIds)[number] | (typeof p3Ids)[number];
export function isP3Style(id: unknown): id is (typeof p3Ids)[number] {
  return typeof id === 'string' && p3Ids.some(value => value === id);
}
export type Theme = 'studio' | 'lookbook';
export type Stage = 'home' | 'style' | 'upload' | 'creation';

export type V2Style = {
  id: StyleId; name: string; description: string; image: string;
  audience: 'female' | 'male';
};
export type V2Reference = {
  id: string; name: string; url: string; role: 'anchor' | 'angle';
};
export type V2Slot = {
  id: string; styleId: string; status: string; attemptId: string | null;
};
export type V2Result = {
  id: string; url: string; slotId: string | null; qa: string;
};
export type V2Creation = {
  id: string; styleIds: string[]; slots: V2Slot[]; results: V2Result[];
  costs: GenerationCost[]; status: string; updatedAt: string; createdAt: string;
};
export type CreationSnapshot = { session: V2Creation; capability: GenerationCapability };
export type V2Work = V2Result & {
  label: string; sessionId: string | null; createdAt: string; href?: string;
};
export type V2Draft = {
  styleId: StyleId; references: { id: string; role: V2Reference['role'] }[];
  idempotencyKey: string;
};
export type V2Decision = 'like' | 'unlike';
export interface PortraitGateway {
  listStyles(): readonly V2Style[];
  uploadReferences(file: File): Promise<V2Reference>;
  createCreation(draft: V2Draft): Promise<V2Creation>;
  getCreation(id: string, signal?: AbortSignal): Promise<CreationSnapshot>;
  confirmAndExecute(id: string, slotId: string, maxCostMicro: number, update: (session: V2Creation) => void): Promise<V2Creation>;
  recoverCreation(id: string, slotId: string, update: (session: V2Creation) => void): Promise<V2Creation>;
  listWorks(signal?: AbortSignal): Promise<{ works: V2Work[]; pending: V2Creation[] }>;
  downloadAsset(asset: V2Result): string;
}

export const previewCapability: GenerationCapability = {
  configured: true, mode: 'api-ready', executionMode: 'server-stream-v1',
  message: '本地示范', model: null, requiresChargeConsent: true,
  budget: { currency: 'CNY', limitMicro: 1000000, perCallMicro: 1000000, remainingMicro: 1000000, reservedMicro: 0 },
};

export class GatewayError extends Error {
  constructor(readonly status: number, message: string, readonly uncertain = false) { super(message); }
}
export function isV2Style(id: unknown): id is StyleId {
  return isP3Style(id) || styleIds.some((style) => style === id);
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const isCreationId = (id: unknown): id is string => typeof id === 'string' && uuid.test(id);
export function fileIssue(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return '请选 JPG、PNG 或 WebP 照片。';
  if (file.size === 0 || file.size > 10 * 1024 * 1024) return '单张照片须在 10 MB 以内，且文件不能为空。';
  return null;
}
export function creationState(session: V2Creation, uncertain: boolean) {
  if (session.results.length) return 'saved';
  if (session.slots.some((slot) => slot.status === 'needs_reconciliation') || session.status === 'needs_reconciliation') return 'unknown';
  if (session.slots.some((slot) => slot.status === 'dispatched' || slot.status === 'leased') || session.status === 'running') return 'running';
  if (session.slots.some((slot) => slot.status === 'queued') || session.status === 'queued') return 'queued';
  if (session.status === 'cancelled' || session.status === 'failed' || session.slots.some((slot) => slot.status === 'failed')) return 'failed';
  return uncertain || session.slots.some((slot) => slot.attemptId || slot.status !== 'ready') ? 'unknown' : 'ready';
}
export function feeFor(capability: GenerationCapability | null, styleId: string | undefined) {
  const budget = capability?.budget;
  if (!budget || budget.currency !== 'CNY' || !Number.isSafeInteger(budget.perCallMicro) || budget.perCallMicro <= 0) return { max: null, allowed: false, reason: '暂时无法确认本次费用。已保存的作品仍可查看。' };
  if (budget.remainingMicro < budget.perCallMicro) return { max: budget.perCallMicro, allowed: false, reason: '当前可用额度不足：剩余 ' + money(budget.remainingMicro) + '，本次需预留 ' + money(budget.perCallMicro) + '。已保存的作品仍可查看和下载。' };
  if (!capability.configured || capability.executionMode !== 'server-stream-v1' || !styleId || (capability.eligibleStyleIds && !capability.eligibleStyleIds.includes(styleId))) return { max: budget.perCallMicro, allowed: false, reason: '当前风格暂不能生成，你的创作已保存。' };
  return { max: budget.perCallMicro, allowed: true, reason: null };
}
const formatMoney = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', currencyDisplay: 'narrowSymbol' });
export const money = (micro: number) => formatMoney.format(micro / 1000000);
