import { queryDatabase } from './scripts/query.mjs';

export const standalone = {
  supported: true,
  visibleToAgent: true,
  intent: '查数据库、表结构、索引和查询结果',
  guide: './references/standalone.md',
};

const fields = ['conn', 'sql', 'limit', 'timeout', 'tables', 'indexes'];
const request = { id: 'database-query', version: 1, validate(q) {
  if (!q || !Object.keys(q).every(k => fields.includes(k)) ||
      (q.conn !== undefined && (typeof q.conn !== 'string' || !q.conn.trim())) ||
      (q.timeout !== undefined && !(Number.isFinite(q.timeout) && q.timeout > 0)) ||
      (q.limit !== undefined && !(Number.isSafeInteger(q.limit) && q.limit >= 0))) return false;
  if (q.tables !== undefined) return Array.isArray(q.tables) && q.tables.every(t => typeof t === 'string' && /^[\w$]+$/.test(t)) &&
    q.sql === undefined && q.limit === undefined && (q.indexes === undefined || (typeof q.indexes === 'boolean' && (!q.indexes || q.tables.length > 0)));
  return typeof q.sql === 'string' && q.sql.trim().length > 0 && q.indexes === undefined;
} };
const result = { id: 'database-evidence', version: 1, validate: r => !!r && typeof r.connection === 'string' &&
  ((r.readonly === true && Array.isArray(r.columns) && Array.isArray(r.rows)) || (Array.isArray(r.tables) && typeof r.markdown === 'string')) };

export default {
  id: 'database.read', inputs: { request }, outputs: { result }, idempotent: true,
  run(_ctx, { request }) { return { status: 'ok', outputs: { result: queryDatabase(request) } }; },
};
