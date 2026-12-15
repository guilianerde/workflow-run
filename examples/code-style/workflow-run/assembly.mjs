export default function assemble(core, _api, { withCodeStyle }) {
  return withCodeStyle(core, {
    workflows: ['feature', 'devQ', 'bug', 'project-review'],
    rules: [{ id: 'trailing-space', scope: 'files', include: ['*.js', '*.mjs'], format: 'eslint' }],
  });
}
