// 全站纸面背景：固定小点点 + 星座连线（复用任务页 stars.js 的绘制）。
// 只读装饰：pointer-events:none、挂在 body 最底层的固定层；
// 指挥中心 / 收件箱 / Agent / 设置类整页壳的背景保持透明即可透出它。
// reduced-motion 由 stars.js 自己早退；宿主不可见时 IntersectionObserver 会停表。
import { startConstellation } from './stars.js';

export const BACKDROP_HOST_ID = 'siteBgfx';

/** 在 body 上铺唯一一层背景；返回 cleanup（移除层 + 停止绘制）。 */
export function mountPageBackdrop(doc = document) {
  if (!doc || !doc.body) return () => {};
  let bg = doc.getElementById(BACKDROP_HOST_ID);
  if (!bg) {
    bg = doc.createElement('div');
    bg.id = BACKDROP_HOST_ID;
    bg.className = 'page-bgfx';
    bg.setAttribute('aria-hidden', 'true');
    doc.body.insertBefore(bg, doc.body.firstChild);
  }
  if (bg.dataset.mounted === '1') return () => {};
  bg.dataset.mounted = '1';
  const stop = startConstellation(bg);
  return () => {
    try {
      if (typeof stop === 'function') stop();
      else if (stop && typeof stop.stop === 'function') stop.stop();
    } catch (_) { /* 忽略 */ }
    bg.remove();
  };
}
