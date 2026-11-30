// 复制到目标项目的 workflow-run/assembly.mjs。安装目录由该项目的运行器解析。
export default async function assemble(core, { loadCapability, addQueryStep }) {
  const nacos = await loadCapability('nacos-config');
  const bug = core.workflows.find(flow => flow.id === 'bug');
  const b2 = bug.nodes.find(n => n.key === 'B2').use;
  b2.shared = [...(b2.shared ?? []), { id: 'nacos', use: nacos }];
  addQueryStep(bug, {
    node: 'B2', consumer: 'diagnose', input: 'nacosFlag', name: 'node.nacos', tool: nacos,
    request: { ...nacos.inputs.request, validate: r => nacos.inputs.request.validate(r) && typeof r.key === 'string' },
    matches: (q, r) => r.source.data_id === q.dataId && (!q.conn || r.source.connection === q.conn) &&
      (!q.group || r.source.group === q.group) && (!q.namespace || r.source.namespace === q.namespace) && Object.hasOwn(r.values, q.key),
  });
  return core;
}
