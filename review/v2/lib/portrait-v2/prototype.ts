import { GatewayError, fileIssue, previewCapability, type PortraitGateway, type V2Creation, type V2Result, type V2Style } from './contract';

/** Design-only sandbox. No HTTP writes, no model, no private filesystem. */
export function makePrototype(styles: readonly V2Style[]): PortraitGateway {
  let current: V2Creation | null = null;
  let urls: string[] = [];
  const fromId = (id: string) => {
    if (!current || current.id !== id) throw new GatewayError(404, '这个演示任务不存在，请重新开始。');
    return current;
  };
  return {
    listStyles: () => styles,
    async uploadReferences(file) {
      const issue = fileIssue(file);
      if (issue) throw new GatewayError(400, issue);
      const url = URL.createObjectURL(file);
      urls = [...urls, url];
      return { id: crypto.randomUUID(), name: file.name, url, role: 'anchor' };
    },
    async createCreation(draft) {
      const at = new Date().toISOString();
      current = { id: 'design-preview', styleIds: [draft.styleId], slots: [{ id: 'design-slot', styleId: draft.styleId, status: 'ready', attemptId: null }], results: [], costs: [], status: 'ready', createdAt: at, updatedAt: at };
      return current;
    },
    async getCreation(id) { return { session: fromId(id), capability: previewCapability }; },
    async confirmAndExecute(id, slotId, _cost, update) {
      const first = fromId(id);
      current = { ...first, status: 'running', slots: [{ ...first.slots[0], status: 'dispatched', attemptId: 'design-attempt' }] };
      update(current);
      await new Promise((resolve) => setTimeout(resolve, 560));
      const style = styles.find((entry) => entry.id === first.styleIds[0]);
      if (!style) throw new GatewayError(404, '样片暂不可用。');
      const result: V2Result = { id: 'design-result', url: style.image, slotId, qa: 'not-assessed' };
      current = { ...current, status: 'awaiting_review', results: [result], slots: [{ ...current.slots[0], status: 'succeeded' }] };
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls = [];
      return current;
    },
    async recoverCreation(id) { return fromId(id); },
    async listWorks() { return { works: [], pending: [] }; },
    downloadAsset(asset) { return asset.url; },
  };
}
