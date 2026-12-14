export const standalone = ['normalize'];

export default async function assemble(core, api) {
  if (api.workflowId && api.workflowId !== 'labels') return core;
  const { default: labels } = await import('./workflows/labels/workflow.mjs');
  const normalize = await api.loadCapability('normalize');
  const workflow = api.registerWorkflow(labels(api, normalize));
  api.addWorkflow(workflow);
  return core;
}
