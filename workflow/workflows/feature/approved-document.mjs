import { hash } from '../../lib/code-snapshot.mjs';
import { T, accept, hostTask, confirmDocument, publishDocument } from '../../shared/modules.mjs';
import { criteriaType } from '../../shared/evidence.mjs';
import { step, fromNode } from '../../shared/development.mjs';

export function approvedDocument(id, goal, ports, draftPrompt, confirmPrompt) {
  const confirm = confirmDocument(id + '.confirm', confirmPrompt);
  const requirement = id === 'requirement';
  const approval = requirement ? { ...confirm, version: 2, inputs: { ...confirm.inputs, draft: T.draft },
    outputs: { ...confirm.outputs, criteria: criteriaType },
    run(ctx, { document, draft }) {
      const criteria = document.criteria ?? draft.criteria;
      if (!criteriaType.validate(criteria)) return { status: 'failed', reason: '验收条件须为非空且不重复的字符串数组，请重试 write' };
      const pending = confirm.run(ctx, { document });
      pending.request.data = { document, criteria };
      return pending;
    },
    resume(ctx, data, reply) {
      const result = confirm.resume(ctx, { document: data.document }, reply);
      if (result.status === 'ok') result.outputs.criteria = data.document.criteria ?? data.draft.criteria;
      return result;
    },
  } : confirm;
  return { id, version: 3, goal, inputs: ports, outputs: { artifact: T.artifact, ...(requirement && { criteria: criteriaType }) },
    expose: { artifact: 'publish.artifact', ...(requirement && { criteria: 'confirm.criteria' }) },
    acceptRework: ({ step, evidence, steps }) => step === 'confirm' && evidence.confirmed === false &&
      !!steps.write?.document && hash(steps.write.document.text) === evidence.digest,
    steps: [
      step('write', hostTask(id + '.draft', ports, 'document', T.document, draftPrompt + ' 返回含 Markdown 正文 text 的对象。'), fromNode(ports)),
      step('confirm', approval, { document: 'write.document', ...(requirement && { draft: 'node.draft' }) }),
      step('publish', publishDocument(id), { document: 'confirm.document' }),
    ], accept,
  };
}
