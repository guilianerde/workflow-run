// DocNexus 的 CLI 可全局安装，知识和模板始终属于当前业务项目。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const DOCNEXUS_INTERNAL = '.docnexus';
export const DOCNEXUS_OUTPUT = 'workflow-run';
export const WORKSPACE = DOCNEXUS_OUTPUT + '/docnexus';
export const DOCNEXUS_HINT = 'DocNexus 是完整工作流的必装组件。请运行 npm install -g @rowansenne/docnexus@1，再从业务项目根运行 workflow-run init。';
export const docnexusRoot = root => path.resolve(root);
export const docnexusWorkspace = root => path.resolve(root, WORKSPACE);
export const docnexusInternal = root => path.resolve(root, DOCNEXUS_INTERNAL); // format 7 安装位置
const windows = process.platform === 'win32';
const cliName = windows ? 'docnexus.cmd' : 'docnexus';
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

export function docnexusConfigured(root) {
  const marker = readJson(path.join(docnexusInternal(root), 'project.json'));
  return marker?.format_version === 7 && marker.output_dir === DOCNEXUS_OUTPUT;
}

export function docnexusBinPath(root) {
  const file = path.join(docnexusInternal(root), 'node_modules', '.bin', cliName);
  return fs.existsSync(file) ? file : null;
}

function packageEntry(dir) {
  const bin = readJson(path.join(dir, 'package.json'))?.bin;
  const entry = typeof bin === 'string' ? bin : bin?.docnexus;
  return entry && fs.existsSync(path.join(dir, entry)) ? path.join(dir, entry) : null;
}

export function cliEntry(root) {
  const dir = docnexusInternal(root);
  const name = Object.keys(readJson(path.join(dir, 'package.json'))?.dependencies ?? {}).find(n => /(^|\/)docnexus$/.test(n));
  return name ? packageEntry(path.join(dir, 'node_modules', name)) : null;
}

function globalBin() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const file = path.resolve(dir, cliName);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch { /* 继续查找 PATH。 */ }
  }
  return null;
}

function execute(root, bin, entry, args, options) {
  if (!bin || (windows && !entry)) return { status: 1, error: new Error(DOCNEXUS_HINT) };
  return spawnSync(entry ? process.execPath : bin, entry ? [entry, ...args] : args, { cwd: root, ...options, shell: false });
}

export function runGlobal(root, args, options) {
  const bin = globalBin();
  // npm 在 Windows 用 .cmd shim。直接运行它声明的 JS，保留参数中的空格和特殊字符。
  const entry = windows && bin ? packageEntry(path.join(path.dirname(bin), 'node_modules', '@rowansenne', 'docnexus')) : null;
  // 全局 CLI 的 status 会回传传入的项目根，使用与绑定校验一致的真实路径。
  const project = fs.realpathSync(root);
  return execute(project, bin, entry, ['--project-root', project, ...args], options);
}

export function commandError(result) {
  const output = String(result.stderr || result.stdout || '').trim();
  try { return JSON.parse(output).message || output; } catch { return result.error?.message || output || 'DocNexus 命令失败'; }
}

export function inspectDocNexus(root) {
  const local = stat(path.join(docnexusInternal(root), 'project.json'));
  const binding = stat(path.join(root, '.docnexus.json'));
  const base = { root: '.', workspace: WORKSPACE, output_dir: DOCNEXUS_OUTPUT, internal: binding ? WORKSPACE + '/.docnexus' : DOCNEXUS_INTERNAL };
  const unavailable = (code, how) => ({ ...base, ok: false, mode: binding ? 'global' : local ? 'local' : null, bin: null, code, how });
  if (local && binding) return unavailable('conflicting_bindings', '同时存在 .docnexus.json 和 .docnexus/project.json。请备份并核对两份绑定，再选择要使用的知识库。');
  for (const dir of [DOCNEXUS_OUTPUT, WORKSPACE, base.internal, WORKSPACE + '/library']) {
    const entry = stat(path.join(root, dir));
    if (entry && !entry.isDirectory()) {
      return unavailable('workspace_mismatch', '知识库须位于项目的 ' + WORKSPACE + '/，请核对目录或软链接 ' + dir);
    }
  }
  if (!binding) {
    if (local && !docnexusConfigured(root)) return unavailable('invalid_local', '请核对旧配置 .docnexus/project.json；兼容格式为 format 7、output_dir=workflow-run。升级前请备份知识和草稿。');
    if (local && docnexusBinPath(root)) return { ...base, ok: true, mode: 'local', bin: './' + DOCNEXUS_INTERNAL + '/node_modules/.bin/' + cliName, how: null };
    if (local) return unavailable('local_cli_missing', '请在业务根运行 npm ci --prefix ./.docnexus 恢复 format 7 项目依赖。');
    return globalBin() ? unavailable('unbound', 'DocNexus 是完整工作流的必装组件，本项目尚未绑定。运行 workflow-run init 接入 ' + WORKSPACE + '/。')
      : unavailable('cli_missing', DOCNEXUS_HINT);
  }
  if (!globalBin()) return unavailable('cli_missing', DOCNEXUS_HINT);
  const id = readJson(path.join(root, '.docnexus.json'))?.project_id;
  const result = runGlobal(root, ['--json', 'status'], { encoding: 'utf8', timeout: 30000 });
  if (result.status !== 0) {
    const detail = commandError(result);
    return unavailable('binding_unavailable', detail + '。请核对本机登记；首次登记须指定 --knowledge-dir ' + WORKSPACE + ' 和原 Git 托管方式。');
  }
  let status;
  try { status = JSON.parse(result.stdout); } catch { /* 在下面统一报告响应不完整。 */ }
  if (!id || status?.initialized !== true || status.project_id !== id || !['host', 'standalone'].includes(status.git_mode)) {
    return unavailable('invalid_status', 'DocNexus status 未返回与 .docnexus.json 一致的项目 ID 和 Git 模式。');
  }
  const project = fs.realpathSync(root);
  const locations = { project_root: '.', workspace_path: WORKSPACE, library_path: WORKSPACE + '/library', internal_directory: base.internal };
  for (const [key, dir] of Object.entries(locations)) {
    if (typeof status[key] !== 'string' || path.relative(path.resolve(project, dir), path.resolve(project, status[key])) !== '') {
      return unavailable('workspace_mismatch', 'DocNexus 绑定位置不符。请核对 ' + key + '，本项目知识库固定为 ' + WORKSPACE + '/。');
    }
  }
  return { ...base, ok: true, mode: 'global', project_id: id, git_mode: status.git_mode, bin: 'docnexus', how: null };
}

export function runDocNexus(root, args, options, state = inspectDocNexus(root)) {
  if (!state.ok) return { status: 1, error: new Error(state.how) };
  return state.mode === 'global' ? runGlobal(root, args, options) : execute(root, docnexusBinPath(root), cliEntry(root), args, options);
}

export const docnexusConnected = root => inspectDocNexus(root).ok;
export const docnexusBin = root => {
  const bin = inspectDocNexus(root).bin;
  return bin?.startsWith('./') ? path.normalize(bin.slice(2)) : bin;
};
