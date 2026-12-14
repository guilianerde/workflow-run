import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readStandards, runCheck, standardPath } from '../../workflow/integrations/standards.mjs';
import { inferStandards } from './infer-standards.mjs';

const json = value => JSON.stringify(value, null, 2) + '\n';

function init(root) {
  const { guides, rules, evidence } = inferStandards(root);
  const manifest = { guides: Object.keys(guides), rules: Object.keys(rules) };
  const files = [
    ...manifest.guides.map(id => ['guides/' + id + '.md', guides[id]]),
    ...manifest.rules.map(id => ['rules/' + id + '.json', json(rules[id])]),
    ['standards.json', json(manifest)],
  ].map(([name, body]) => [standardPath(root, name), body]);
  for (const [file] of [...files, [standardPath(root, 'standards.lock.json')]]) {
    if (fs.existsSync(file)) throw new Error(file + ' 已存在，请用 standards preview 查看，保留原文件');
  }
  const created = [];
  try {
    for (const [file, body] of files) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, body, { flag: 'wx' });
      created.push(file);
    }
    return { ...readStandards(root, { preview: true }), evidence };
  } catch (error) {
    for (const file of created) fs.unlinkSync(file);
    throw error;
  }
}

function approve(root, expected) {
  const { version, digest, approved } = readStandards(root, { preview: true });
  if (digest !== expected) throw new Error('确认摘要与当前内容不符，请重新执行 standards preview');
  if (!approved) {
    const file = standardPath(root, 'standards.lock.json');
    const temp = file + '.' + randomUUID();
    fs.writeFileSync(temp, json({ version, digest }), { flag: 'wx' });
    try { fs.renameSync(temp, file); }
    finally { fs.rmSync(temp, { force: true }); }
  }
  return { version, digest, approved: true };
}

export async function standards(root, args) {
  const [action, value, digest] = args;
  if (args.length === 1) {
    if (action === 'infer') return inferStandards(root);
    if (action === 'init') return init(root);
    if (action === 'preview') return readStandards(root, { preview: true });
    if (action === 'check') {
      const { guides, rules, ...status } = readStandards(root);
      return { ...status, guides: Object.keys(guides), rules: Object.keys(rules) };
    }
  }
  if (action === 'approve' && value === '--confirm' && args.length === 3) return approve(root, digest);
  if (action === 'run' && args.length === 2) {
    const { rules, version } = readStandards(root);
    if (rules[value]?.kind !== 'check') throw new Error('仅能执行已确认的程序检查 ' + value);
    return { id: value, version, ...await runCheck(root, rules[value], { diagnostics: true }) };
  }
  throw new Error('用法: workflow-run standards infer | init | preview | approve --confirm <摘要> | check | run <规则名>');
}
