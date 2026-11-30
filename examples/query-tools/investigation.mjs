// 作为 workflow-run/assembly.mjs 使用，或通过 flow --assembly 指定。
export default async function assemble(core, { loadCapability, addQueryStep }) {
  const database = await loadCapability('database-query');
  const codeGraph = await loadCapability('code-graph');
  const bug = core.workflows.find(f => f.id === 'bug');
  const feature = core.workflows.find(f => f.id === 'feature');

  core.shared.push({ id: 'database', use: database });
  feature.shared = [...(feature.shared ?? []), { id: 'codeGraph', use: codeGraph }];
  addQueryStep(bug, {
    node: 'B2', consumer: 'diagnose', input: 'databaseQuery', name: 'core.database', tool: database,
    matches: (query, result) => (!query.conn || result.connection === query.conn) && (!query.tables || result.missing.length === 0),
  });
  addQueryStep(feature, {
    node: 'F2', consumer: 'investigate', input: 'codeQuery', name: 'workflow.codeGraph', tool: codeGraph,
  });
  return core;
}
