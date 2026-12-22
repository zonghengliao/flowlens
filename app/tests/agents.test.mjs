import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_TEAMS, ROOT_COLOR, escHtml, teamMeta, agentColor, agentInitial,
  buildArchitecture, fmtElapsed, fmtClock, toolPrefix, nodeHtml, teamHtml,
  rootHtml, feedLineHtml, diffCommands, mergeCommands, feedEmptyHtml
} from '../src/agents.js';

function sampleData() {
  return {
    generatedAt: 1000,
    agents: [
      { name: 'laoliu', role: '总协调 · 主助手', description: '老六', team: 'root', teamLabel: '主协调', lead: false, root: true, working: true, sessionTitle: '协调派卡', activityDesc: '正在分发任务', startedAt: 940, recent: [{ id: 'c1', agent: 'laoliu', ts: 995, tool: 'terminal', text: 'hermes kanban list' }] },
      { name: 'manong', role: '开发团队总管', description: '开发团队总管', team: 'dev', teamLabel: '开发团队', lead: true, root: false, working: false, recent: [] },
      { name: 'backend-developer', role: '后端开发工程师', description: '后端开发工程师：开发', team: 'dev', teamLabel: '开发团队', lead: false, root: false, working: true, sessionTitle: 'FlowLens-70 后端', activityDesc: '写 handlers', startedAt: 950, recent: [{ id: 'c2', agent: 'backend-developer', ts: 996, tool: 'patch', text: '修改 src/lib.rs' }] },
      { name: 'architect', role: '系统架构师', description: '系统架构师', team: 'dev', teamLabel: '开发团队', lead: false, root: false, working: false, recent: [] },
      { name: 'jiucai', role: '股票团队总管', description: '股票团队总管', team: 'stock', teamLabel: '股票团队', lead: true, root: false, working: false, recent: [] },
      { name: 'bull', role: '多头研究员', description: '多头研究员', team: 'stock', teamLabel: '股票团队', lead: false, root: false, working: false, recent: [] },
      { name: 'chief-writer', role: '写作团队总管', description: '写作团队总管', team: 'writing', teamLabel: '写作团队', lead: true, root: false, working: false, recent: [] },
      { name: 'dev-local', role: '本地模型代理', description: '', team: 'other', teamLabel: '独立 / 辅助', lead: false, root: false, working: false, recent: [] },
      { name: 'mystery', role: '未知', description: '', team: 'weird', teamLabel: '', lead: false, root: false, working: false, recent: [] }
    ],
    commands: [
      { id: 'c1', agent: 'laoliu', ts: 995, tool: 'terminal', text: 'hermes kanban list' },
      { id: 'c2', agent: 'backend-developer', ts: 996, tool: 'patch', text: '修改 src/lib.rs' }
    ],
    workingCount: 2,
    totalCount: 9
  };
}

test('escHtml 转义尖括号与引号', () => {
  assert.equal(escHtml('<img src="x" onerror=\'y\'>&'), '&lt;img src=&quot;x&quot; onerror=&#39;y&#39;&gt;&amp;');
  assert.equal(escHtml(null), '');
});

test('agentInitial 英文取前两位、中文取首字', () => {
  assert.equal(agentInitial('manong'), 'MA');
  assert.equal(agentInitial('backend-developer'), 'BA');
  assert.equal(agentInitial('老六'), '老');
  assert.equal(agentInitial(''), '?');
});

test('teamMeta / agentColor 回退规则', () => {
  assert.equal(teamMeta('dev').label, '开发团队');
  assert.equal(teamMeta('nope').key, 'other');
  assert.equal(agentColor({ root: true, team: 'root' }), ROOT_COLOR);
  assert.equal(agentColor({ team: 'stock' }), AGENT_TEAMS[1].color);
  assert.equal(agentColor({ team: 'weird' }), AGENT_TEAMS[3].color);
  assert.equal(agentColor(null), AGENT_TEAMS[3].color);
});

test('buildArchitecture 分出根节点 / 总管 / 成员，成员按工作中优先', () => {
  const arch = buildArchitecture(sampleData());
  assert.equal(arch.root.name, 'laoliu');
  assert.equal(arch.working, 2);
  assert.equal(arch.total, 9);
  const dev = arch.teams.find(t => t.key === 'dev');
  assert.equal(dev.lead.name, 'manong');
  assert.deepEqual(dev.members.map(m => m.name), ['backend-developer', 'architect']);
  assert.equal(dev.working, 1);
  assert.equal(dev.total, 3);
  const other = arch.teams.find(t => t.key === 'other');
  assert.deepEqual(other.members.map(m => m.name), ['dev-local', 'mystery']);
  assert.equal(arch.teams.length, 4);
});

test('buildArchitecture 无数据 / 无 other 成员时隐藏空 other 队', () => {
  const arch = buildArchitecture({ agents: [{ name: 'a', team: 'dev', root: false, working: false }] });
  assert.equal(arch.root, null);
  assert.deepEqual(arch.teams.map(t => t.key), ['dev']);
  const empty = buildArchitecture(null);
  assert.equal(empty.teams.length, 0);
  assert.equal(empty.total, 0);
});

test('fmtElapsed 人话时长', () => {
  assert.equal(fmtElapsed(0, 100), '');
  assert.equal(fmtElapsed(98, 100), '刚刚');
  assert.equal(fmtElapsed(70, 100), '30 秒');
  assert.equal(fmtElapsed(1000, 1120), '2 分钟');
  assert.equal(fmtElapsed(1000, 1000 + 7200), '2 小时');
  assert.equal(fmtElapsed(1000, 1000 + 3 * 86400), '3 天');
});

test('fmtClock 输出 HH:MM:SS', () => {
  assert.match(fmtClock(1700000000), /^\d{2}:\d{2}:\d{2}$/);
});

test('toolPrefix 按工具给符号', () => {
  assert.equal(toolPrefix('terminal'), '$');
  assert.equal(toolPrefix('patch'), '✎');
  assert.equal(toolPrefix('search_files'), '⌕');
  assert.equal(toolPrefix('kanban_create'), '▪');
});

test('nodeHtml 空闲卡紧凑、只显示待命', () => {
  const h = nodeHtml(sampleData().agents[1], { nowSec: 1000 });
  assert.match(h, /ag-node idle lead/);
  assert.match(h, /data-agent="manong"/);
  assert.match(h, /待命/);
  assert.ok(!h.includes('ag-marq'));
  assert.ok(!h.includes('工作中'));
});

test('nodeHtml 工作卡含任务 / 活动 / 滚动命令 / 动画元素', () => {
  const a = sampleData().agents[2];
  const h = nodeHtml(a, { nowSec: 1000 });
  assert.match(h, /ag-node working/);
  assert.match(h, /工作中/);
  assert.match(h, /FlowLens-70 后端/);
  assert.match(h, /写 handlers/);
  assert.match(h, /✎ 修改 src\/lib.rs/);
  assert.match(h, /class="ag-eq"/);
  assert.match(h, /class="ag-mq"/);
});

test('nodeHtml 对任务 / 命令做 HTML 转义（防注入）', () => {
  const a = { name: 'x', role: 'r', team: 'dev', working: true, sessionTitle: '<script>alert(1)</script>', activityDesc: 'a & b', recent: [{ id: 'i', ts: 1, tool: 'terminal', text: '"quoted" <tag>' }] };
  const h = nodeHtml(a, { nowSec: 10 });
  assert.ok(!h.includes('<script>'));
  assert.match(h, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(h, /&quot;quoted&quot; &lt;tag&gt;/);
  assert.match(h, /a &amp; b/);
});

test('rootHtml / teamHtml 输出根节点与团队面板', () => {
  const data = sampleData();
  const arch = buildArchitecture(data);
  const r = rootHtml(arch.root, 1000);
  assert.match(r, /调度中枢 · 主助手/);
  assert.match(r, /ag-node working big root/);
  const dev = arch.teams.find(t => t.key === 'dev');
  const th = teamHtml(dev, 1000);
  assert.match(th, /ag-team hot/);
  assert.match(th, /开发团队/);
  assert.match(th, /<b>1<\/b> 工作中 · 3 人/);
  assert.match(th, /data-agent="manong"/);
  assert.match(th, /data-agent="backend-developer"/);
  const stock = teamHtml(arch.teams.find(t => t.key === 'stock'), 1000);
  assert.match(stock, /ag-team"/);
  assert.ok(!stock.includes('工作中 ·'));
});

test('feedLineHtml 含时间 / Agent 颜色 / 工具前缀 / 新行标记', () => {
  const c = { id: 'c9', agent: 'backend-developer', ts: 1700000000, tool: 'terminal', text: 'cargo test --locked' };
  const h = feedLineHtml(c, '#4F86C6', true);
  assert.match(h, /class="ag-fl new"/);
  assert.match(h, /data-agent="backend-developer"/);
  assert.match(h, /data-id="c9"/);
  assert.match(h, /--tc:#4F86C6/);
  assert.match(h, /cargo test --locked/);
  assert.match(h, /class="ag-ft">\d{2}:\d{2}:\d{2}</);
});

test('diffCommands 找出新命令，mergeCommands 去重排序并限量', () => {
  const prev = new Set(['a', 'b']);
  const cmds = [{ id: 'b' }, { id: 'c' }, { id: 'd' }];
  assert.deepEqual(diffCommands(prev, cmds).map(x => x.id), ['c', 'd']);
  assert.deepEqual(diffCommands([], null), []);
  const merged = mergeCommands(
    [{ id: 'b', ts: 20 }, { id: 'a', ts: 10 }],
    [{ id: 'c', ts: 30 }, { id: 'b', ts: 25 }],
    2
  );
  assert.deepEqual(merged.map(x => [x.id, x.ts]), [['b', 25], ['c', 30]]);
  const all = mergeCommands([], [{ id: 'z', ts: 2 }, { id: 'y', ts: 1 }], 10);
  assert.deepEqual(all.map(x => x.id), ['y', 'z']);
});

test('feedEmptyHtml 提示空态', () => {
  assert.match(feedEmptyHtml(), /最近 30 分钟没有命令记录/);
});
