// 静态防回归：main.js 用到别的模块的导出名就必须 import（曾漏 import cleanUiPrefs，构建不报错、点开设置页才炸）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');

const main = readFileSync(path.join(SRC, 'main.js'), 'utf8');
const lines = main.split('\n');
const importLines = lines.filter(l => /^\s*import\s/.test(l));
const bodyNoImports = main.replace(/import\s*\{[^}]*\}\s*from\s*['"][^'"]+['"];?/g, '').replace(/^\s*import\s.*$/gm, '');

// 收集 main.js 从本地模块导入的名字（支持跨行 import 块）
const importedFrom = new Map(); // 模块文件 -> Set(names)
const namespaceMods = new Set(); // import * as X from './x.js' 的模块，用法是 X.foo，不适用裸名检查
for (const m of main.matchAll(/import\s*\*\s*as\s+\w+\s+from\s*['"]\.\/([\w.-]+)['"]/g)) namespaceMods.add(m[1]);
for (const m of main.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]\.\/([\w.-]+)['"]/g)) {
  const names = m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0]).filter(Boolean);
  const set = importedFrom.get(m[2]) || new Set();
  names.forEach(n => set.add(n));
  importedFrom.set(m[2], set);
}

function exportsOf(file) {
  const src = readFileSync(path.join(SRC, file), 'utf8');
  const out = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  for (const m of src.matchAll(/export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop()).filter(Boolean).forEach(n => out.add(n));
  }
  return out;
}

const MODULES = readdirSync(SRC).filter(f => f.endsWith('.js') && f !== 'main.js');

test('main.js 的本地 import 名都能在对应模块里找到导出', () => {
  const bad = [];
  for (const [file, names] of importedFrom) {
    const ex = exportsOf(file);
    for (const n of names) if (!ex.has(n)) bad.push(file + ':' + n);
  }
  assert.deepEqual(bad, [], '导入名不存在：' + bad.join(', '));
});

test('main.js 用到的本地模块导出名都已 import', () => {
  const missing = [];
  for (const file of MODULES) {
    if (namespaceMods.has(file)) continue;
    const names = exportsOf(file);
    for (const n of names) {
      // 只用 word-boundary 判断正文是否引用了该名字（排除同名属性 / 字符串中的偶然命中：要求不是 foo.name 形式）
      const re = new RegExp('(?<![.\\w$])' + n.replace(/\$/g, '\\$') + '(?![\\w$])');
      if (!re.test(bodyNoImports)) continue;
      // 同名函数也可能在 main.js 里本地定义（如 fmtBytes 之类），本地有定义就不算缺 import
      const localDef = new RegExp('(?:function|const|let|var)\\s+' + n + '\\b').test(bodyNoImports);
      if (localDef) continue;
      if (!(importedFrom.get(file) || new Set()).has(n)) missing.push(file + ':' + n);
    }
  }
  assert.deepEqual(missing, [], '用到但没 import：' + missing.join(', '));
});
