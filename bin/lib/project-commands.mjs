import fs from 'node:fs';
import path from 'node:path';
import { TPL_DIR, MANIFEST, findManifests, fileHash, lstat, ok, sha256, warn, writeFile } from './core.mjs';

const commands = [
  { env: 'workbuddy', skill: 'dev', dir: '.codebuddy', file: 'dev.md', template: 'workbuddy/dev.md' },
  { env: 'workbuddy', skill: 'devq', dir: '.codebuddy', file: 'devQ.md', template: 'commands/devQ.md' },
  { env: 'claude', skill: 'devq', dir: '.claude', file: 'devQ.md', template: 'commands/devQ.md' },
  { env: 'qwen', skill: 'devq', dir: '.qwen', file: 'devQ.toml', template: 'commands/devQ.toml' },
];

function syncCommand(root, cmd, records, install) {
  const host = path.join(root, cmd.dir);
  const directory = path.join(host, 'commands');
  const relative = [cmd.dir, 'commands', cmd.file].join('/');
  const file = path.join(root, relative);
  for (const dir of [host, directory]) {
    const stat = lstat(dir);
    if (stat && !stat.isDirectory()) {
      if (install) warn(`无法安装 ${file}，命令目录不是普通目录`);
      return;
    }
  }
  const content = fs.readFileSync(path.join(TPL_DIR, 'bin', cmd.template), 'utf8').replaceAll('{{skillDir}}', cmd.dir + '/skills/devq');
  const digest = sha256(content);
  // WorkBuddy 的旧 /dev 安装清单只用原模板内容标识归属。
  const previous = records[relative] ?? (cmd.skill === 'dev' ? digest : null);
  if (install) {
    fs.mkdirSync(directory, { recursive: true });
    try { fs.writeFileSync(file, content, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!lstat(file)?.isFile() || !previous || fileHash(file) !== previous) {
        warn(`保留已有的项目命令：${file}`); return;
      }
      if (digest !== previous) fs.writeFileSync(file, content);
    }
    records[relative] = digest;
    ok(`已安装项目命令：${file}`);
  } else if (previous && lstat(file)?.isFile() && fileHash(file) === previous) {
    fs.unlinkSync(file);
    try { fs.rmdirSync(directory); } catch { /* 目录中可能还有用户命令。 */ }
    ok(`已移除项目命令：${file}`);
  }
}

export function commandRecords(manifests) {
  return Object.assign({}, ...manifests.map(m => m.projectCommands).reverse());
}
export function installProjectCommands(root, envs, skills, records) {
  for (const cmd of commands) if (envs.includes(cmd.env) && skills.includes(cmd.skill)) syncCommand(root, cmd, records, true);
  if (Object.keys(records).length) {
    const { base, m } = findManifests(root)[0];
    writeFile(path.join(base, MANIFEST), JSON.stringify({ ...m, projectCommands: records }, null, 2) + '\n');
  }
}
export function removeProjectCommands(root, manifests) {
  const records = commandRecords(manifests);
  for (const cmd of commands) {
    if (manifests.some(m => m.skills[cmd.skill])) syncCommand(root, cmd, records, false);
  }
}
