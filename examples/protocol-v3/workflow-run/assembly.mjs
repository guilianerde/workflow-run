// 把此目录复制到项目根的 workflow-run/，使用已安装运行器传入的契约函数。
export default function assemble(core, { contract, defineStep, defineNode, defineWorkflow, defineGuide, defineRule }) {
  const text = contract('inspection-text', value => typeof value === 'string' && !!value.trim());
  const inspect = defineStep({
    id: 'inspection.inspect', version: 1, inputs: { file: text }, outputs: { summary: text },
    guides: ['core.inspect'], rules: ['workflow.coverage'], reply: text, idempotent: true,
    run: (_ctx, data) => ({ status: 'wait', request: { recipient: 'host', prompt: '提交核对摘要字符串', data } }),
    resume: (_ctx, _data, summary) => ({ status: 'ok', outputs: { summary } }),
  });
  const node = defineNode({
    id: 'inspection', version: 1, goal: '核对变更', inputs: inspect.inputs, outputs: inspect.outputs,
    expose: { summary: 'inspect.summary' },
    steps: [{ id: 'inspect', use: inspect, from: { file: 'node.file' } }],
    accept: ({ summary }) => ({ pass: !!summary.trim() }),
  });
  const workflow = defineWorkflow({
    id: 'inspection', entry: 'I1', inputs: inspect.inputs,
    rules: [defineRule({ id: 'coverage', version: 1, kind: 'agent', instruction: '列出变更涉及的测试路径和检查依据' })],
    nodes: [{ key: 'I1', use: node, from: { file: 'run.input.file' } }],
    transitions: [{ id: 'done', from: 'I1', to: '$end' }],
  });
  return { ...core, workflows: [...core.workflows, workflow],
    guides: [...(core.guides ?? []), defineGuide({ id: 'inspect', version: 1, file: 'inspect.md' })],
    rules: [...(core.rules ?? []), defineRule({
      id: 'source', kind: 'check', mandatory: true, version: 1,
      when: ctx => ctx.workflowId === 'inspection' && ctx.step === 'inspect',
      check: ({ inputs }) => ({ pass: inputs.file.endsWith('.mjs'), reason: '需要 .mjs 源文件' }),
    })],
  };
}
