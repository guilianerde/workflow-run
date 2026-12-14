#!/usr/bin/env node
// 为技术方案和上线方案只读查询同需求、同分支的 dev 产物。
import path from 'node:path';
import { parseArgs } from 'node:util';
import { documentSources } from '../integrations/document-sources.mjs';

try {
  const { values } = parseArgs({ options: { root: { type: 'string', default: '.' }, branch: { type: 'string' }, id: { type: 'string' } } });
  if (!values.branch || !values.id) throw new Error('用法：document-sources.mjs --branch <开发分支> --id <文档运行id>');
  console.log(JSON.stringify(documentSources(path.resolve(values.root), values.branch, values.id), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
