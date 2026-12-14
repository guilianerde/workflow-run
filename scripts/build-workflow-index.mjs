import fs from 'node:fs';
import { builtins } from '../workflow/assembly.mjs';
import { indexOf, indexFile } from '../workflow/integrations/builtin-index.mjs';

fs.writeFileSync(indexFile, JSON.stringify(indexOf(builtins), null, 2) + '\n');
