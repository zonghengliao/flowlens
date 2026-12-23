/* 复评 P2-3：远程地址明文风险判断（与 src-tauri/src/remote.rs 的 url_host / is_loopback_host /
   needs_insecure_ack 同一口径）。纯函数，不碰 DOM / invoke，main.js 与 node --test 直接引用。 */

/** 取 URL 主机名（小写，去掉 userinfo、端口与 IPv6 方括号）。 */
export function urlHost(base) {
  const b = String(base == null ? '' : base).trim();
  const i = b.indexOf('://');
  const after = i >= 0 ? b.slice(i + 3) : b;
  const authority = after.split(/[/?#]/)[0] || '';
  const hostport = authority.split('@').pop() || '';
  if (hostport.startsWith('[')) return (hostport.slice(1).split(']')[0] || '').toLowerCase();
  return (hostport.split(':')[0] || '').toLowerCase();
}

/** 主机名是否本机回环（localhost / *.localhost / 127.x / ::1）。 */
export function isLoopbackHost(host) {
  const h = String(host == null ? '' : host).replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h.startsWith('127.');
}

/** 明文 http 且主机不是本机回环 → 必须显式勾选「允许明文连接」才能保存/试连。 */
export function needsInsecureAck(url) {
  return String(url == null ? '' : url).trim().toLowerCase().startsWith('http://')
    && !isLoopbackHost(urlHost(url));
}
