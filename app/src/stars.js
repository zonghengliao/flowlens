/**
 * 画布背景「星座连线」——品牌星座连线风格（原稿 use-constellation-fx.ts）。
 *
 * 语义与原版一致：
 *   · 星点极慢漂移（0.22px/帧），看着几乎静止
 *   · 近距星点自动连线（越近越亮）
 *   · 鼠标是「第 0 号点」：附近星点被吸过来并连上，不动鼠标画面很安静
 *   · 每颗星按自己的相位/周期闪（twinkle），不会全场一起眨眼
 *   · prefers-reduced-motion: reduce → 不启动
 *   · 页面切到后台 → 暂停 rAF
 *
 * 配色跟 FlowLens 主题走：浅色 深海蓝 #51697C + 漂木棕点缀；
 * 深色 雾蓝 #7FA0B8 + 暖棕点缀（读 CSS 变量 --brand / --star-accent）。
 */

const LINK_DIST = 140;
const MOUSE_RADIUS = 190;
const MOUSE_LINK_DIST = 200;

function readRgb(varName, fallback) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (!raw) return fallback;
  const hex = raw.replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)].join(',');
  }
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16)].join(',');
  }
  return fallback;
}

function palette() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const brand = readRgb('--brand', dark ? '127,160,184' : '81,105,124');
  const accent = readRgb('--star-accent', dark ? '201,180,156' : '183,157,136');
  if (dark) {
    return { dot: brand, gold: accent, link: brand, dotAlpha: 0.62, linkAlpha: 0.34 };
  }
  return { dot: brand, gold: accent, link: brand, dotAlpha: 0.5, linkAlpha: 0.28 };
}

export function startConstellation(stage) {
  if (!stage) return () => {};
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return () => {};
  }
  const host = stage.querySelector('.canvas') || stage;
  const canvas = document.createElement('canvas');
  canvas.className = 'stars';
  canvas.setAttribute('aria-hidden', 'true');
  host.insertBefore(canvas, host.firstChild);

  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, DPR = 1;
  let particles = [];
  let raf = 0, running = false, colorTick = 0, onScreen = true;
  let pal = palette();

  const mouse = { x: -9999, y: -9999, active: false };

  function spawn() {
    const n = Math.max(50, Math.min(170, Math.round((W * H) / 9000)));
    particles = Array.from({ length: n }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      vx: (Math.random() - 0.5) * 0.22,
      vy: (Math.random() - 0.5) * 0.22,
      r: Math.random() * 1.4 + 1.1,
      gold: Math.random() < 0.18,
      twPhase: Math.random() * Math.PI * 2,
      twPeriod: 3 + Math.random() * 5,
    }));
  }

  function resize() {
    const rect = host.getBoundingClientRect();
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = rect.width;
    H = rect.height;
    canvas.width = Math.max(1, Math.round(W * DPR));
    canvas.height = Math.max(1, Math.round(H * DPR));
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    spawn();
  }

  function step() {
    if (colorTick++ % 60 === 0) pal = palette();
    ctx.clearRect(0, 0, W, H);

    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.x < -10) p.x = W + 10; else if (p.x > W + 10) p.x = -10;
      if (p.y < -10) p.y = H + 10; else if (p.y > H + 10) p.y = -10;
    }

    if (mouse.active) {
      for (const p of particles) {
        const dx = mouse.x - p.x, dy = mouse.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < MOUSE_RADIUS * MOUSE_RADIUS && d2 > 1) {
          const d = Math.sqrt(d2);
          const f = (1 - d / MOUSE_RADIUS) * 0.55;
          p.x += (dx / d) * f;
          p.y += (dy / d) * f;
        }
      }
    }

    const linkMax = LINK_DIST;
    ctx.lineWidth = 1.1;
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const a = particles[i], b = particles[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < linkMax) {
          ctx.strokeStyle = `rgba(${pal.link},${((1 - d / linkMax) * pal.linkAlpha).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    if (mouse.active) {
      ctx.lineWidth = 1.4;
      for (const p of particles) {
        const d = Math.hypot(p.x - mouse.x, p.y - mouse.y);
        if (d < MOUSE_LINK_DIST) {
          ctx.strokeStyle = `rgba(${pal.dot},${((1 - d / MOUSE_LINK_DIST) * 0.55).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(mouse.x, mouse.y);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }
      }
    }

    // 闪烁光晕（先光晕后点）
    const now = performance.now() / 1000;
    for (const p of particles) {
      const s = Math.sin((now * Math.PI * 2) / p.twPeriod + p.twPhase);
      if (s <= 0.55) continue;
      const k = Math.pow(s, 8);
      if (k < 0.02) continue;
      const R = 7 + p.r * 2.2;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
      const tone = p.gold ? pal.gold : pal.dot;
      g.addColorStop(0, `rgba(${tone},${(k * 0.4 * pal.dotAlpha).toFixed(3)})`);
      g.addColorStop(1, `rgba(${tone},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const p of particles) {
      ctx.fillStyle = p.gold
        ? `rgba(${pal.gold},${(pal.dotAlpha * 1.15).toFixed(3)})`
        : `rgba(${pal.dot},${pal.dotAlpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (running) raf = requestAnimationFrame(step);
  }

  function start() {
    if (running || !onScreen || document.hidden) return;
    running = true;
    raf = requestAnimationFrame(step);
  }
  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function toLocal(cx, cy) {
    const r = host.getBoundingClientRect();
    mouse.x = cx - r.left;
    mouse.y = cy - r.top;
    mouse.active = mouse.x >= -40 && mouse.y >= -40 && mouse.x <= r.width + 40 && mouse.y <= r.height + 40;
  }
  const onMove = (e) => toLocal(e.clientX, e.clientY);
  const onLeave = () => { mouse.active = false; mouse.x = -9999; mouse.y = -9999; };
  const onVis = () => { if (document.hidden) stop(); else start(); };

  resize();
  start();
  window.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('pointerleave', onLeave);
  window.addEventListener('blur', onLeave);
  document.addEventListener('visibilitychange', onVis);

  const ro = new ResizeObserver(() => resize());
  ro.observe(host);
  let io = null;
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      onScreen = !!(entries[0] && entries[0].isIntersecting);
      if (onScreen) start(); else stop();
    });
    io.observe(host);
  }

  return () => {
    stop();
    ro.disconnect();
    if (io) io.disconnect();
    window.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('blur', onLeave);
    document.removeEventListener('visibilitychange', onVis);
    canvas.remove();
  };
}
