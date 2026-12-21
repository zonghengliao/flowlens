// 失败指纹（FlowLens-46）前端纯函数：归一化 / 取错误行 / 指纹 / 摘要文案。
// 归一化规则必须与后端 src-tauri/src/failsig.rs 保持一致（双端单测锁死）：
// 去时间戳、去路径与数字、id 归位、小写、FNV-1a 64 位取低 32 位 → 8 位十六进制。

export const MAX_LOG_BYTES = 64 * 1024;
export const MAX_SAMPLE_CHARS = 200;
export const MAX_NORM_CHARS = 160;

const PUNCT = /^[\[\](){}"',;`<>|]+|[\[\](){}"',;`<>|]+$/g;
const TS_CHARS = /^[0-9:.\-TZ+tz]+$/;
const HEX = /^[0-9a-f]{6,64}$/;

export function stripPunct(t) {
  return String(t == null ? '' : t).replace(PUNCT, '');
}

export function isTsToken(t) {
  return t.length >= 8 && (t.includes(':') || t.includes('-')) && /[0-9]/.test(t) && TS_CHARS.test(t);
}

export function digitsToHash(s) {
  return String(s).replace(/[0-9]+/g, '#');
}

export function normalizeLine(line) {
  const out = [];
  for (const raw of String(line == null ? '' : line).split(/\s+/)) {
    const t = stripPunct(raw);
    if (!t || isTsToken(t)) continue;
    const low = t.toLowerCase();
    if (low.startsWith('t_') && low.length > 2 && low.length <= 40 && /^[a-z0-9_]+$/.test(low.slice(2))) {
      out.push('t_<id>');
      continue;
    }
    if (low.startsWith('local-') && low.length > 12 && HEX.test(low.slice(6))) {
      out.push('local-<id>');
      continue;
    }
    if (low.includes('://')) {
      const i = low.indexOf('://');
      const scheme = low.slice(0, i);
      const rest = low.slice(i + 3);
      const slash = rest.indexOf('/');
      const host = slash >= 0 ? rest.slice(0, slash) : rest;
      out.push(`${scheme}://${digitsToHash(host)}/<path>`);
      continue;
    }
    if (HEX.test(low) && /[0-9]/.test(low) && /[a-f]/.test(low)) {
      out.push('<hex>');
      continue;
    }
    if (low.includes('/') && low.length > 1) {
      out.push('<path>');
      continue;
    }
    out.push(digitsToHash(low));
  }
  const joined = out.join(' ');
  const chars = Array.from(joined);
  return chars.length > MAX_NORM_CHARS ? chars.slice(0, MAX_NORM_CHARS).join('') : joined;
}

export function sigOf(normalized) {
  // FNV-1a 64 位，用 BigInt 保精度，取低 32 位
  let h = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(normalized);
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  const low = Number(h & 0xffffffffn) >>> 0;
  return low.toString(16).padStart(8, '0');
}

const ERR_WORDS = [
  'error', 'panic', 'exception', 'traceback', 'failed', 'failure', 'denied', 'enospc',
  'no space', 'timeout', 'timed out', 'refused', 'quota', 'exhausted', 'exceed', 'fatal',
  'crashed', 'abort', 'gave up', 'gave_up', 'exit code', 'exited with code', 'eof',
  'unknown', 'invalid', 'not found', 'unavailable', 'http 4', 'http 5', 'status 4',
  'status 5',
];

export function hasErrWord(line) {
  const low = String(line || '').toLowerCase();
  return ERR_WORDS.some((w) => low.includes(w));
}

export function pickErrorLine(text) {
  for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
    const l = line.trim();
    if (l && !/^Session[: ]/i.test(l) && hasErrWord(l)) return l;
  }
  return null;
}

export function pickErrorField(text) {
  const hit = pickErrorLine(text);
  if (hit) return hit;
  for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
    const l = line.trim();
    if (l.length >= 8 && !l.startsWith('Session:') && !l.startsWith('Session ')) return l;
  }
  return null;
}

export function signatureOf(text) {
  const line = pickErrorLine(text);
  if (!line) return null;
  const normalized = normalizeLine(line);
  if (!normalized) return null;
  return { sig: sigOf(normalized), normalized, sample: Array.from(line).slice(0, MAX_SAMPLE_CHARS).join('') };
}

export function signatureOfField(text) {
  const line = pickErrorField(text);
  if (!line) return null;
  const normalized = normalizeLine(line);
  if (!normalized) return null;
  return { sig: sigOf(normalized), normalized, sample: Array.from(line).slice(0, MAX_SAMPLE_CHARS).join('') };
}

// ---------- 展示口径 ----------

export function sigAgo(secs, now) {
  const s = Math.max(0, Math.floor(secs || 0));
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

export function sigGroupTitle(g) {
  const n = g && g.count ? g.count : 0;
  return `出现 ${n} 次`;
}

export function sigOutcomeLabel(outcomes) {
  const arr = Array.isArray(outcomes) ? outcomes : [];
  if (!arr.length) return '';
  return arr.join(' / ');
}

export function sigTotal(rep) {
  const g = rep && Array.isArray(rep.groups) ? rep.groups : [];
  return g.reduce((a, x) => a + (x.count || 0), 0);
}

export function sigSummary(rep) {
  if (!rep) return '正在扫描…';
  if (rep.err) return `扫描失败：${rep.err}`;
  const g = Array.isArray(rep.groups) ? rep.groups : [];
  if (!g.length) return `暂无失败指纹（失败 run ${rep.totalRuns || 0} 条）`;
  const top = g[0];
  return `${g.length} 类指纹 · 失败 run ${sigTotal(rep)} 条 · 最多「${top.normalized}」×${top.count}`;
}

export function sigChipText(rep) {
  if (!rep || rep.err) return '';
  const g = Array.isArray(rep.groups) ? rep.groups : [];
  if (!g.length) return '';
  return `${g.length} 类失败指纹`;
}

/** 生成复制给 AI 诊断 / 建卡的摘要文本（只含数据，不含任何命令执行）。 */
export function sigCopyText(rep, limit = 5) {
  if (!rep || !Array.isArray(rep.groups) || !rep.groups.length) return '';
  const lines = [`失败指纹聚类（共 ${rep.totalRuns || 0} 条失败 run）`];
  rep.groups.slice(0, limit).forEach((g, i) => {
    const ids = (g.tasks || []).map((t) => t.taskId).join('、');
    lines.push(`${i + 1}. [${g.sig}] ×${g.count}（${sigOutcomeLabel(g.outcomes)}）`);
    lines.push(`   样例：${g.sample}`);
    lines.push(`   归一化：${g.normalized}`);
    if (ids) lines.push(`   涉及任务：${ids}`);
  });
  return lines.join('\n');
}
