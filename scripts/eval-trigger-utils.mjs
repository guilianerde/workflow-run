export function isApiErrorText(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = JSON.parse(value);
    return parsed !== null
      && typeof parsed === 'object'
      && !Array.isArray(parsed)
      && parsed.error !== undefined
      && parsed.error !== null;
  } catch {
    return false;
  }
}

export function checkActualModels(models, required) {
  if (!required) return { ok: true, missing: 0, mismatched: [] };
  const observed = models.filter((model) => typeof model === 'string' && model);
  const missing = models.length - observed.length;
  const mismatched = [...new Set(observed.filter((model) => !model.includes(required)))];
  return {
    ok: models.length > 0 && missing === 0 && mismatched.length === 0,
    missing,
    mismatched,
  };
}

export function classifyTriggerTool(toolName, input, skills) {
  if (toolName === 'Skill') {
    const match = input.match(/"(?:skill|command|name)"\s*:\s*"([^"]+)"/);
    const selected = match ? match[1].replace(/^\//, '').split(/\s/)[0] : '';
    const name = selected === 'devQ' ? 'devq' : selected;
    return skills.includes(name) ? name : `other:${selected}`;
  }
  if (toolName === 'Read') {
    const match = input.match(/skills[\\/]+([^\\/"]+)[\\/]+SKILL\.md/);
    if (match) return skills.includes(match[1]) ? match[1] : `other:${match[1]}`;
  }
  return 'none';
}

// Claude 的会话日志将原生命令及自动展开的 Skill 正文存为相邻的两条 user 消息。
// 只看初次请求，避免把后续 Skill 工具调用产生的正文当作初始分流。
export function firstNativeSkill(transcript, skills) {
  let command;
  for (const line of transcript.split('\n')) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { return null; }
    if (ev.isSidechain) continue;
    if (ev.type === 'assistant') return null;
    if (ev.type !== 'user') continue;
    const content = ev.message?.content;
    if (!command) {
      const tags = typeof content === 'string' && /^<command-message>[^<]+<\/command-message>\s*<command-name>\/([^<\s/]+)<\/command-name>/.exec(content);
      if (!tags || ev.isMeta || !ev.uuid || !ev.cwd) return null;
      command = { name: tags[1] === 'devQ' ? 'devq' : tags[1], uuid: ev.uuid, cwd: ev.cwd.replaceAll('\\', '/') };
      continue;
    }
    if (ev.isMeta !== true || ev.parentUuid !== command.uuid || !Array.isArray(content)) return null;
    const header = content[0]?.type === 'text' && content[0].text?.split(/\r?\n/, 1)[0];
    const prefix = 'Base directory for this skill: ';
    if (!header || !header.startsWith(prefix)) return null;
    const directory = header.slice(prefix.length).replaceAll('\\', '/');
    if (!directory.endsWith('/skills/' + command.name)) return null;
    const local = ['.claude', '.agents'].some(host => directory === command.cwd + '/' + host + '/skills/' + command.name);
    return local && skills.includes(command.name) ? command.name : 'other:' + command.name;
  }
  return null;
}
