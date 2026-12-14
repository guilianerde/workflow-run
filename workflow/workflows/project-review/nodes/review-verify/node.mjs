import { T, hostTask, ok, wait } from '../../../../shared/modules.mjs';

import { basis, findings } from '../../contracts.mjs';
import { reviewNode } from '../../node-factory.mjs';

const task = hostTask('review.verify', { basis, review: T.review, impact: T.text }, 'findings', findings,
  '用 locate.mjs 定位并复核，严重问题按用户选择处理，未复核标 pending。' +
  '逐项保留 review.candidates 中的 id。排除项提交 {id,verification:"excluded",reason}，写明排除依据。' +
  '返回数组（零发现为 []），每项含唯一 id、severity（CRITICAL/HIGH/MEDIUM/LOW）、verification（confirmed/pending）、' +
  'scope（in_scope/outside）、file、正整数 line 与 summary。');

const verify = { ...task, version: 2,
  resume(_ctx, data, rows) {
    const ids = new Set(data.review.candidates.map(c => c.id));
    for (const row of rows) {
      if (!ids.delete(row.id) && row.verification === 'excluded') return wait('host', '排除项必须对应候选编号，请重新提交完整数组。', data);
    }
    if (ids.size) return wait('host', '尚未复核 ' + [...ids].join('、') + '。' + task.prompt, data);
    return ok({ findings: rows });
  },
};

export const verifyNode = reviewNode('verify', '复核发现', verify);
