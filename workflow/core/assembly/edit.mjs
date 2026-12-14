import { checkId, freezeDefinition } from '../contracts/index.mjs';
import { definitions } from '../registry/identity.mjs';

// 编辑器只更换装配条目。每次从当前版本读取，允许断开后重连，最终统一编译。
function collection(read, write, field, key = 'id') {
  function index(id) {
    const i = read().findIndex(item => item[key] === id);
    if (i < 0) throw new Error(`${field} 未注册 ${id}`);
    return i;
  }
  return {
    get(id) { return read()[index(id)]; },
    add(item) {
      checkId(item?.[key], field);
      if (read().some(entry => entry[key] === item[key])) throw new Error(`${field} 重复标识 ${item[key]}`);
      write([...read(), item]);
    },
    replace(id, item) {
      const i = index(id);
      if (id !== item?.[key]) throw new Error(`替换 ${field} 时须保留 ${key}=${id}`);
      write(read().with(i, item));
    },
    remove(id) { write(read().toSpliced(index(id), 1)); },
  };
}

function scope(caps) {
  return { mount: (id, use) => caps.add({ id, use }), unmount: caps.remove,
    replaceCapability: (id, use) => caps.replace(id, { id, use }) };
}

function editWorkflow(flows, id) {
  const read = () => flows.get(id);
  const update = changes => flows.replace(id, { ...read(), ...changes });
  const items = (field, key) => collection(() => read()[field] ?? [], list => update({ [field]: list }), field, key);
  const nodes = items('nodes', 'key');
  const edges = items('transitions');
  read();
  return {
    ...scope(items('shared')),
    addNode: nodes.add, replaceNode: nodes.replace, removeNode: nodes.remove,
    addTransition: edges.add, replaceTransition: edges.replace, removeTransition: edges.remove,
    setEntry(key) { update({ entry: key }); },
  };
}

export function editAssembly(core, registry = definitions()) {
  function publish(field, list) {
    registry.check({ [field]: list });
    core[field] = freezeDefinition(list);
  }
  registry.check(core);
  for (const field of ['workflows', 'shared', 'hooks']) freezeDefinition(core[field]);
  const items = field => collection(() => core[field] ?? [], list => publish(field, list), field);
  const flows = items('workflows');
  return {
    ...registry.registrations, ...scope(items('shared')), workflow: id => editWorkflow(flows, id),
    addWorkflow: flows.add, replaceWorkflow: flows.replace, removeWorkflow: flows.remove,
  };
}
