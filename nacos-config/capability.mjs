import { defineCapability } from '../workflow/core/api.mjs';
import { readConfiguration } from './scripts/config.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const fields = ['conn', 'files', 'profile', 'dataId', 'key', 'group', 'namespace', 'format', 'apiVersion', 'timeout'];
const request = { id: 'nacos-query', version: 1, validate(value) {
  return !!value && text(value.dataId) && Object.keys(value).every(k => fields.includes(k)) &&
    ['conn', 'profile', 'key', 'group', 'namespace', 'format', 'apiVersion'].every(k => value[k] === undefined || text(value[k])) &&
    (value.files === undefined || (Array.isArray(value.files) && value.files.length > 0 && value.files.every(text) && !value.conn)) &&
    (value.timeout === undefined || (Number.isFinite(value.timeout) && value.timeout > 0 && value.timeout <= 300));
} };
const result = { id: 'nacos-snapshot', version: 1, validate: value => !!value && text(value.source?.data_id) &&
  text(value.source.sha256) && text(value.source.read_at) && !!value.values && typeof value.values === 'object' };

export default defineCapability({
  version: 1,
  id: 'nacos-config', inputs: { request }, outputs: { result }, idempotent: true,
  async run(ctx, { request }) {
    return { status: 'ok', outputs: { result: await readConfiguration(request, { cwd: ctx.root }) } };
  },
});
