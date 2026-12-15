// 请求、回执与发布记录共用同一套站点和页面身份检查。
export function wikiSite(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Wiki 站点必须是无凭据的 HTTP(S) 地址');
  }
  return url.href.replace(/\/+$/, '');
}

function pageIds(value, site) {
  if (!URL.canParse(value)) throw new Error('无法从 Wiki 链接解析页面编号');
  const url = new URL(value);
  if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) throw new Error('Wiki 页面链接无效');
  if (site) {
    const base = new URL(wikiSite(site));
    const prefix = base.pathname.replace(/\/$/, '');
    if (base.origin !== url.origin || (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/'))) {
      throw new Error('Wiki 链接与配置站点不一致');
    }
  }
  const pathname = decodeURIComponent(url.pathname);
  return [...url.searchParams.getAll('pageId'), ...Array.from(pathname.matchAll(/\/pages\/(\d+)(?=\/|$)/g), m => m[1])];
}

export function resolvePageId(value, site) {
  if (/^\d+$/.test(String(value))) return String(value);
  const ids = pageIds(value, site);
  if (!ids.length || !/^\d+$/.test(ids[0]) || ids.some(id => id !== ids[0])) {
    throw new Error('无法从 Wiki 链接确定唯一页面编号，请核对路径和 pageId');
  }
  return ids[0];
}

// 无编号的友好链接只信任按 ID 读回的地址。
export function pageMatches(site, pageId, page, trustedLink) {
  if (String(page?.id) !== String(pageId)) return false;
  try {
    const ids = pageIds(page.url, site);
    return ids.length ? ids.every(id => id === String(pageId)) : page.url === trustedLink;
  } catch { return false; }
}
