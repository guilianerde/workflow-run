// 只从本地项目提取可复查的线索。代码、配置正文和个人工具链不进入团队规范。
import fs from 'node:fs';
import path from 'node:path';
import { findFiles, inferCommands } from '../../workflow/scripts/infer-profile.mjs';

const source = /\.(?:[cm]?[jt]sx?|java|kt|go|py|rs|cs|vue|php|rb|swift|cpp|c|h)$/i;
const namedTest = /(?:^|\/)test[-_]|[._-](?:tests?|spec)\.|Tests?\./;
const isTest = f => namedTest.test(f) || /(?:^|\/)(?:__tests__|tests?|spec)\//.test(f);
const configuration = /^(?:\.editorconfig|\.?(?:prettier|eslint)(?:rc|\.config)(?:\.\w+)?|biome\.jsonc?|checkstyle\.xml|\.golangci\.\w+|\.?ruff\.toml|rustfmt\.toml)$/;

function fileNaming(files) {
  const stems = files.map(f => path.parse(f).name).filter(s => !/^[a-z0-9]+$/.test(s));
  if (stems.length < 2) return null;
  if (stems.every(s => /^[a-z0-9]+(-[a-z0-9]+)+$/.test(s))) return 'kebab-case';
  if (stems.every(s => /^[a-z0-9]+(_[a-z0-9]+)+$/.test(s))) return 'snake_case';
  if (stems.every(s => /^[A-Z][a-zA-Z0-9]*$/.test(s))) return 'PascalCase';
  if (stems.every(s => /^[a-z][a-zA-Z0-9]*$/.test(s))) return 'camelCase';
  return null;
}

function indentation(file) {
  if (fs.statSync(file).size > 128 * 1024) return;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const levels = lines.map(s => /^([ \t]+)[^\s*]/.exec(s)?.[1]).filter(Boolean);
  if (!levels.length) return;
  if (levels.every(s => s.startsWith('\t'))) return '制表符';
  const size = Math.min(...levels.map(s => s.length));
  if ([2, 4, 8].includes(size) && levels.every(s => !s.includes('\t') && s.length % size === 0)) return size + ' 个空格';
}

export function inferStandards(root) {
  const { draft, evidence } = inferCommands(root);
  const configs = fs.readdirSync(root, { withFileTypes: true })
    .filter(e => e.isFile() && configuration.test(e.name)).map(e => e.name).sort();
  const files = findFiles(root, name => source.test(name), 200)
    .map(f => path.relative(root, f).split(path.sep).join('/'))
    .filter(f => /^[\p{L}\p{N}_@./ -]+$/u.test(f)).sort();
  const tests = files.filter(isTest).sort((a, b) => Number(namedTest.test(b)) - Number(namedTest.test(a))).slice(0, 3);
  const examples = files.filter(f => !isTest(f)).slice(0, 60);
  const naming = fileNaming(examples);
  const samples = examples.map(f => indentation(path.join(root, f))).filter(Boolean);
  const style = samples.length >= 2 && new Set(samples).size === 1 ? samples[0] : null;
  const guide = (name, ...lines) => ['# ' + name, '', ...lines.filter(Boolean), ''].join('\n');
  const guides = {
    'coding-style': guide('编码风格',
      configs.length && '遵循当前目录适用的格式与静态检查配置。根目录可查 ' + configs.join('、') + '。',
      style && '样本中的缩进单位为 ' + style + '，若局部配置不同，以配置为准。',
      naming && '同类源文件沿用样本中的 ' + naming + ' 命名。',
      '沿用同模块的命名、错误处理与日志写法，避免整文件重排。',
      draft.lint && '提交前核对 ' + draft.lint + ' 的结果。'),
    architecture: guide('模块边界',
      '沿用同类功能所在的模块和依赖方向。变更公共接口时列出调用方与兼容影响。',
      examples.length && '对照已有实现 ' + examples.slice(0, 3).join('、') + '。'),
    testing: guide('测试与验证',
      '为行为变化覆盖成功路径和关键失败路径。记录实际命令、结果及未验证范围。',
      tests.length && '参考现有测试 ' + tests.join('、') + '。',
      draft.test && '项目测试命令为 ' + draft.test + '。'),
  };
  const rules = {
    coverage: { kind: 'agent', mandatory: false, instruction: '对照本轮行为变化，列出对应测试路径、断言和运行结果。缺少覆盖时指出具体场景。' },
  };
  // 命令来自 inferCommands 的固定模板，不复制或解析 package.json 中的 shell 正文。
  for (const id of ['lint', 'test']) {
    if (draft[id]) rules[id] = { kind: 'check', mandatory: false, command: draft[id].split(' ') };
  }
  return { guides, rules, evidence: { configs, tests, examples: examples.slice(0, 3), naming,
    indentation: { sampled: examples.length, measured: samples.length, style },
    lint: evidence.lint ?? null, test: evidence.test ?? null } };
}
