import fs from 'node:fs';
import path from 'node:path';
import { changedFileVersions } from '../../lib/code-snapshot.mjs';
import { matchGlob } from '../../lib/path-match.mjs';

// 文件来自步骤绑定的改动或审查清单。已删除文件没有可检查的正文。
export function selectedFiles(root, target, current) {
  const files = target.scope === 'diff' ? Object.keys(changedFileVersions(root, current.merge_base)) : target.paths;
  const base = fs.realpathSync(root);
  return [...new Set(files)].sort().filter(file => {
    if (/[\0\r\n\\:*?"<>|\[\]{}]/.test(file) || file.split('/').some(p => !p || p === '..' || p === '.' || p === '.git')) {
      throw new Error('风格检查文件路径无效');
    }
    if (target.exclude?.some(glob => matchGlob(file, glob))) throw new Error('风格检查范围含已排除文件');
    const absolute = path.join(base, file);
    const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
    if (!stat) return false;
    if (!stat.isFile() || fs.realpathSync(absolute) !== absolute) throw new Error('风格检查仅允许项目内普通文件');
    return true;
  });
}
