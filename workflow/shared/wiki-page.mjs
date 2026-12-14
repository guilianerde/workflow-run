// 同时核对路径和查询参数中的页面编号。无编号的友好链接只信任按 ID 读回的地址。
export function pageMatches(site, pageId, page, trustedLink) {
  if (String(page?.id) !== String(pageId) || !URL.canParse(page.url)) return false;
  const url = new URL(page.url);
  if (url.origin !== new URL(site).origin || url.username || url.password) return false;
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return false; }
  const ids = [...url.searchParams.getAll('pageId'), ...Array.from(pathname
    .matchAll(/\/pages\/(\d+)(?=\/|$)/g), m => m[1])];
  return ids.length ? ids.every(id => id === String(pageId)) : page.url === trustedLink;
}
