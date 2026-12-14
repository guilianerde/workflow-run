import { step, verify } from '../../../../shared/development.mjs';
import { assertionCheck } from '../../evidence.mjs';

const regression = verify('bug-verification', true);
export const verifiedFix = { ...regression, version: 3, expose: { verification: 'assertion.verification' },
  steps: [...regression.steps, step('assertion', assertionCheck(true), { reproduction: 'node.reproduction',
    change: 'node.change', previous: 'node.previous', verification: 'regression.verification' })] };
