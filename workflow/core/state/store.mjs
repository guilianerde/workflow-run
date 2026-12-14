import fs from 'node:fs';
import path from 'node:path';
import { readMeta, updateMeta } from '../../lib/meta-store.mjs';

export const terminal = s => ['cancelled', 'completed'].includes(s);
export const timestamp = () => new Date().toISOString();
export const active = new Map();
export const validId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/;
export const assertRevision = (s, rev) => {
  if (rev !== undefined && rev !== s.revision) throw new Error(`运行版本冲突：${s.revision}`);
};

// 历史读取和取消不要求原装配仍可导入。
export function runStore(root) {
  if (!root || !path.isAbsolute(root)) throw new Error('root 需要绝对路径');
  const runDir = path.join(root, 'workflow-run', 'runs');
  const fileOf = (id) => {
    if (typeof id !== 'string' || !validId.test(id)) throw new Error('无效的 runId');
    return path.join(runDir, id, 'state.json');
  };
  const edit = (id, change, lockWaitMs = 0) => updateMeta(fileOf(id), change, { root, lockWaitMs });
  const status = (id) => {
    const state = readMeta(fileOf(id));
    if (!state.id) throw new Error(`找不到运行 ${id}`);
    return state;
  };
  const list = () => fs.existsSync(runDir) ? fs.readdirSync(runDir).filter(id => validId.test(id) && fs.existsSync(fileOf(id))).map(id => {
    const s = status(id);
    return { id, workflowId: s.workflowId, status: s.status, node: s.visits.at(-1)?.key ?? null, revision: s.revision };
  }) : [];

  return {
    edit, list, status, fileOf,
    cancel({ id, reason, expectedRevision }) {
      if (!reason?.trim()) throw new Error('取消需要原因');
      status(id);
      const state = edit(id, s => {
        if (terminal(s.status)) return s;
        assertRevision(s, expectedRevision);
        s.status = 'cancelled'; s.reason = reason; s.pending = null; s.revision++; s.updated = timestamp();
        delete s.worker; return s;
      });
      active.get(fileOf(id))?.abort();
      return state;
    },
  };
}
