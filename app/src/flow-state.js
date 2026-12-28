// 流程拉取的过期响应判定（纯函数，node --test 可直接 import）。
// 每次切换看板/项目或发起新的 loadFlow/poll 都会递增 flowGen；
// 只有请求序号仍是最新、且目标 board/project 未变化时，响应才允许写入页面状态。

export function isFlowRequestCurrent(req, seq, board, project) {
  return !!(req && req.gen === seq && req.board === board && req.project === project);
}

export function flowTargetKey(board, project) {
  return String(board == null ? '' : board) + '\u0001' + String(project == null ? '' : project);
}
