// 只把本次入口的版本传给同一模块目录内的本地 ESM 导入。
export function resolve(specifier, context, nextResolve) {
  const result = nextResolve(specifier, context);
  if (!/^(?:\.|\/|file:)/.test(specifier) || !context.parentURL?.includes('workflowSnapshot=')) return result;
  const parent = new URL(context.parentURL);
  const roots = parent.searchParams.getAll('workflowRoot');
  function scoped(resolved) {
    if (!roots.some(root => resolved.url.startsWith(root))) return resolved;
    const url = new URL(resolved.url);
    if (!/\.m?js$/.test(url.pathname)) return resolved;
    url.searchParams.delete('workflowRoot');
    for (const root of roots) url.searchParams.append('workflowRoot', root);
    url.searchParams.set('workflowSnapshot', parent.searchParams.get('workflowSnapshot'));
    return { ...resolved, url: url.href };
  }
  return result.then ? result.then(scoped) : scoped(result);
}
