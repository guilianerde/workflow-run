import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { defineNode, defineStep } from '../../../../core/api.mjs';
import { hash } from '../../../../lib/code-snapshot.mjs';
import { T, accept, ok } from '../../../../shared/modules.mjs';

import { inputs, target, wikiDir, checkTarget } from '../../shared.mjs';

const convert = defineStep({
  id: 'wiki.convert', version: 1, inputs: { target, banner: inputs.banner, noBanner: inputs.noBanner }, outputs: { html: T.artifact }, idempotent: true,
  run({ root, runId }, { target, banner, noBanner }) {
    checkTarget(root, target);
    const file = path.join('workflow-run', 'runs', runId, 'artifacts', 'wiki.html');
    const script = fs.realpathSync(path.join(wikiDir(root), 'scripts/md-to-wiki.mjs'));
    const args = [script, target.file, file];
    if (noBanner) args.push('--no-banner');
    else if (banner) args.push('--banner', banner);
    execFileSync(process.execPath, args, { cwd: root, stdio: 'pipe' });
    return ok({ html: { path: file, digest: hash(fs.readFileSync(path.join(root, file))) } });
  },
});
export const convertNode = defineNode({ id: 'convert', version: 2, goal: '转换并校验 XHTML', inputs: { target }, outputs: convert.outputs, accept,
  expose: { html: 'convert.html' },
  steps: [{ id: 'convert', use: convert, from: { target: 'node.target', banner: 'run.input.banner', noBanner: 'run.input.noBanner' } }] });
