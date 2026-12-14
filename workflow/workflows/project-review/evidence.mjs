import { hash } from '../../lib/code-snapshot.mjs';

// 候选编号随问题内容保留，复审重排不会改变编号。
export const candidates = blockers => [...new Set(blockers)].map(summary => ({
  id: 'R-' + hash(summary).slice(0, 12), summary,
}));

export function reviewEvidence({ comparison, findings, review }) {
  const candidatesById = new Map(review.candidates.map(row => [row.id, row.summary]));
  const rows = findings.map(f => f.verification === 'excluded'
    ? `- [${f.id}] 排除 · ${candidatesById.get(f.id)} · ${f.reason}`
    : `- [${f.id}] ${f.severity} · ${f.verification === 'confirmed' ? '已确认' : '待确认'} · ${f.file}:${f.line} · ${f.summary}`);
  rows.push(...comparison.uncovered.map(file => '- 未覆盖 · ' + file));
  return rows.length ? ['## 本轮复核与覆盖依据', ...rows].join('\n') : '';
}

export function matchesEvidence(text, data) {
  const required = reviewEvidence(data);
  if (!required) return true;
  const visible = text.replace(/<!--[\s\S]*?-->/g, '').trimEnd();
  if (!visible.endsWith('\n' + required)) return false;
  const prefix = visible.slice(0, -required.length);
  for (const row of data.findings) {
    if (row.verification === 'excluded') continue;
    const wrong = row.verification === 'pending' ? /✅|已确认|已复核|\bconfirmed\b/ : /⚠|待确认|\bpending\b/;
    if (prefix.split('\n').some(line => (line.includes(row.id) || line.includes(row.file + ':' + row.line)) && wrong.test(line))) return false;
  }
  return true;
}
