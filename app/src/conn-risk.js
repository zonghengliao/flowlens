/* 复评 P2-3 / 安全边界：远程地址明文风险判断 + origin 绑定提示。
   与 src-tauri/src/remote.rs 的 url_host / is_loopback_host / needs_insecure_ack / url_origin
   同一口径。纯函数，不碰 DOM / invoke，main.js 与 node --test 直接引用。 */

/** 解析 URL；缺 scheme 时按 http:// 补全（与 Rust url_host 一致）。解析失败返回 null。 */
function parseUrl(base) {
  const b = String(base == null ? '' : base).trim();
  if (!b) return null;
  try { return new URL(b); } catch {}
  if (b.includes('://')) return null;
  try { return new URL('http://' + b); } catch { return null; }
}

/** 取 URL 主机名（小写，去掉 userinfo、端口与 IPv6 方括号）。 */
export function urlHost(base) {
  const u = parseUrl(base);
  if (!u) return '';
  return u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

/** 是否合法 IPv4 点分四段（0..255，不允许前导零 / 缺段 / 多段）。 */
function isIPv4Loopback(h) {
  const parts = h.split('.');
  if (parts.length !== 4) return false;
  const nums = [];
  for (const p of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(p)) return false;
    const n = Number(p);
    if (n > 255) return false;
    nums.push(n);
  }
  return nums[0] === 127;
}

/** 是否恰好是 IPv6 回环地址 ::1（支持压缩/展开写法；IPv4-mapped 不算）。 */
function isIPv6Loopback(h) {
  if (!h.includes(':') || h.includes('.') || h.includes('%')) return false;
  const parts = h.split('::');
  if (parts.length > 2) return false;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const valid = g => /^[0-9a-f]{1,4}$/i.test(g);
  if (!left.every(valid) || !right.every(valid)) return false;
  const groups = left.length + right.length;
  if (parts.length === 2 ? groups >= 8 : groups !== 8) return false;
  const full = new Array(8).fill(0);
  for (let i = 0; i < left.length; i++) full[i] = parseInt(left[i], 16);
  for (let i = 0; i < right.length; i++) full[8 - right.length + i] = parseInt(right[i], 16);
  return full.slice(0, 7).every(n => n === 0) && full[7] === 1;
}

/** 主机名是否本机回环：仅 localhost / *.localhost、合法 127.0.0.0/8 IPv4、::1。
 *  域名不能靠 127. 前缀冒充（如 127.evil.com / 127.0.0.1.evil.com 一律不算）。 */
export function isLoopbackHost(host) {
  let h = String(host == null ? '' : host).trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.includes(':')) return isIPv6Loopback(h);
  return isIPv4Loopback(h);
}

/** 明文 http 且主机不是本机回环 → 必须显式勾选「允许明文连接」才能保存/试连。 */
export function needsInsecureAck(url) {
  const b = String(url == null ? '' : url).trim();
  let u;
  try { u = new URL(b); } catch {
    return b.toLowerCase().startsWith('http://') && !isLoopbackHost(urlHost(b));
  }
  return u.protocol === 'http:' && !isLoopbackHost(u.hostname);
}

/** URL origin（scheme + host + port，已归一化：scheme/host 小写、默认端口省略）；非 http(s) 或解析失败返回 ''。 */
export function urlOrigin(base) {
  const b = String(base == null ? '' : base).trim();
  if (!b) return '';
  try {
    const u = new URL(b);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch { return ''; }
}

/** 两个地址是否同一 origin（scheme + host + port）；任一方无效都返回 false。 */
export function sameOrigin(a, b) {
  const oa = urlOrigin(a);
  return oa !== '' && oa === urlOrigin(b);
}

/** 访问令牌输入框的 placeholder / 提示：只有目标与已保存 URL 同 origin 才允许留空沿用旧令牌。 */
export function tokenFieldHint({ savedUrl = '', hasToken = false, url = '' } = {}) {
  if (!hasToken) return { placeholder: 'Dashboard session token', hint: '', reusable: false };
  if (sameOrigin(url, savedUrl)) {
    const host = urlHost(savedUrl);
    return {
      placeholder: '已保存（' + host + '）· 同源留空沿用现有令牌',
      hint: '（已保存，留空不改；换服务器必须重填）',
      reusable: true
    };
  }
  const from = urlHost(savedUrl) || '原服务器';
  return {
    placeholder: '地址已变更（原 ' + from + '）· 请重新输入令牌',
    hint: '（已保存令牌仅绑定原服务器，不会发往新地址）',
    reusable: false
  };
}
