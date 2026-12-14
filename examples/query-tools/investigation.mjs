// 作为 workflow-run/assembly.mjs 使用，或通过 flow --assembly 指定。
export default async function assemble(core, api, { withQueryNode }) {
  const database = await api.loadCapability('database-query');
  const bug = core.workflows.find(f => f.id === 'bug');
  const feature = core.workflows.find(f => f.id === 'feature');

  api.mount('database', database);
  if (bug) api.replaceWorkflow('bug', withQueryNode(bug, {
    nodeId: 'bug-cause-database', version: 1,
    node: 'B2', consumer: 'diagnose', input: 'databaseQuery', name: 'core.database', tool: database,
    matches: (query, result) => (!query.conn || result.connection === query.conn) && (!query.tables || result.missing.length === 0),
  }));
  if (!feature) return core;
  const codeGraph = await api.loadCapability('code-graph');
  api.replaceWorkflow('feature', withQueryNode(feature, {
    nodeId: 'business-scenarios-code-graph', version: 1,
    node: 'F2', consumer: 'investigate', input: 'codeQuery', name: 'workflow.codeGraph', tool: codeGraph,
  }));
  api.workflow('feature').mount('codeGraph', codeGraph);
  return core;
}
