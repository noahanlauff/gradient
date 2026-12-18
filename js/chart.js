// Grade-over-time chart: a pink line for real grades, a dashed cyan line for what-if,
// and a cursor you can drag to see what was graded on each day.

const NS = 'http://www.w3.org/2000/svg';
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const el = (name, attrs = {}, parent) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
};

const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const one = (n) => (Math.round(n * 10) / 10).toFixed(1);

function niceTicks(min, max, count = 4) {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

export function createChart(host, { onScrub } = {}) {
  host.classList.add('chart-host');
  host.innerHTML = '';
  const svg = el('svg', { class: 'chart-svg', role: 'img', tabindex: '0', 'aria-label': 'Grade over time' }, host);
  const tip = document.createElement('div');
  tip.className = 'chart-tip glass';
  tip.hidden = true;
  host.appendChild(tip);

  let data = { real: [], whatif: null, highlight: null, branch: 0 };
  let geo = null;
  let active = -1;
  let drawn = false;
  let hadWhatif = false;
  let morphFrame = 0;

  const series = () => (data.whatif && data.whatif.length ? data.whatif : data.real);

  function layout() {
    const W = Math.max(260, host.clientWidth);
    const H = W < 520 ? 190 : 230;
    const pad = { l: 38, r: 14, t: 14, b: 24 };
    const all = [...data.real, ...(data.whatif || [])];
    let t0 = Math.min(...all.map((p) => p.t));
    let t1 = Math.max(...all.map((p) => p.t));
    if (!isFinite(t0)) {
      t0 = Date.now() - 86400000;
      t1 = Date.now();
    }
    if (t1 - t0 < 86400000) {
      t0 -= 86400000;
      t1 += 86400000;
    }
    let lo = Math.min(...all.map((p) => p.percent));
    let hi = Math.max(...all.map((p) => p.percent));
    if (!isFinite(lo)) {
      lo = 0;
      hi = 100;
    }
    const room = Math.max(3, (hi - lo) * 0.18);
    lo = Math.max(0, Math.floor(lo - room));
    hi = Math.ceil(hi + room);
    const x = (t) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
    const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    return { W, H, pad, t0, t1, lo, hi, x, y };
  }

  const pathOf = (points) => points.map((p, i) => `${i ? 'L' : 'M'}${geo.x(p.t).toFixed(1)} ${geo.y(p.percent).toFixed(1)}`).join(' ');

  function render() {
    geo = layout();
    const { W, H, pad } = geo;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    svg.innerHTML = '';

    const defs = el('defs', {}, svg);
    const grad = el('linearGradient', { id: 'g-area', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: '0', 'stop-color': 'var(--pink)', 'stop-opacity': '.2' }, grad);
    el('stop', { offset: '1', 'stop-color': 'var(--pink)', 'stop-opacity': '0' }, grad);
    const blur = el('filter', { id: 'g-glow', x: '-20%', y: '-40%', width: '140%', height: '180%' }, defs);
    el('feGaussianBlur', { stdDeviation: '4' }, blur);

    for (const v of niceTicks(geo.lo, geo.hi)) {
      const yy = geo.y(v).toFixed(1);
      el('line', { class: 'grid-line', x1: pad.l, x2: W - pad.r, y1: yy, y2: yy }, svg);
      el('text', { class: 'axis', x: pad.l - 8, y: yy, 'text-anchor': 'end', 'dominant-baseline': 'middle' }, svg).textContent = `${v}%`;
    }
    const mid = (geo.t0 + geo.t1) / 2;
    [[geo.t0, 'start'], [mid, 'middle'], [geo.t1, 'end']].forEach(([t, anchor]) => {
      el('text', { class: 'axis', x: geo.x(t), y: H - 6, 'text-anchor': anchor }, svg).textContent = fmtDay(t);
    });

    if (data.highlight) {
      const x0 = Math.max(pad.l, geo.x(data.highlight.from));
      const x1 = Math.min(W - pad.r, geo.x(data.highlight.to));
      el('rect', { class: 'window', x: x0, y: pad.t, width: Math.max(2, x1 - x0), height: H - pad.t - pad.b, rx: 8 }, svg);
    }

    const real = data.real;
    const dim = !!(data.whatif && data.whatif.length);
    if (real.length) {
      const d = pathOf(real);
      const base = (H - pad.b).toFixed(1);
      const area = `${d} L${geo.x(real[real.length - 1].t).toFixed(1)} ${base} L${geo.x(real[0].t).toFixed(1)} ${base} Z`;
      const g = el('g', { class: `real${dim ? ' dim' : ''}` }, svg);
      el('path', { class: 'area', d: area }, g);
      el('path', { class: 'glow', d, filter: 'url(#g-glow)' }, g);
      const line = el('path', { class: 'line', d, pathLength: '1' }, g);
      if (!drawn && !reduceMotion()) {
        line.classList.add('draw');
        g.classList.add('fade-in');
      }
      if (real.length === 1) el('circle', { class: 'dot-real', cx: geo.x(real[0].t), cy: geo.y(real[0].percent), r: 4 }, g);
    }
    if (dim) {
      const g = el('g', { class: `whatif${hadWhatif || reduceMotion() ? '' : ' fade-in'}` }, svg);
      // Only the part that differs from the real line is drawn, so the pink line stays
      // visible up to the point where the what-if changes branch away from it.
      el('path', { class: 'line', d: pathOf(data.whatif.slice(Math.max(0, Math.min(data.branch || 0, data.whatif.length - 1)))) }, g);
      const last = data.whatif[data.whatif.length - 1];
      el('circle', { class: 'dot-whatif', cx: geo.x(last.t), cy: geo.y(last.percent), r: 4 }, g);
    }
    hadWhatif = dim;
    drawn = true;

    const cursor = el('g', { class: 'cursor', visibility: 'hidden' }, svg);
    el('line', { class: 'cursor-line', x1: 0, x2: 0, y1: pad.t, y2: H - pad.b }, cursor);
    el('circle', { class: 'cursor-dot', cx: 0, cy: 0, r: 5.5 }, cursor);
    svg._cursor = cursor;
    if (active >= 0) place(Math.min(active, series().length - 1), false);
  }

  function place(index, announce = true) {
    const pts = series();
    if (!pts.length) return;
    active = Math.max(0, Math.min(pts.length - 1, index));
    const p = pts[active];
    const cx = geo.x(p.t);
    const cy = geo.y(p.percent);
    const cursor = svg._cursor;
    cursor.setAttribute('visibility', 'visible');
    cursor.setAttribute('transform', `translate(${cx.toFixed(1)} 0)`);
    cursor.querySelector('.cursor-dot').setAttribute('cy', cy.toFixed(1));
    cursor.classList.toggle('is-whatif', !!(data.whatif && data.whatif.length));
    tip.hidden = false;
    tip.textContent = `${fmtDay(p.t)} · ${one(p.percent)}%`;
    const half = tip.offsetWidth / 2;
    const tx = Math.max(half + 4, Math.min(geo.W - half - 4, cx));
    const above = cy - 44 > 0;
    tip.style.transform = `translate(${(tx - half).toFixed(1)}px, ${(above ? cy - 42 : cy + 14).toFixed(1)}px)`;
    if (announce && onScrub) onScrub(p, active);
  }

  function nearest(clientX) {
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * geo.W;
    const pts = series();
    let best = 0;
    let bestD = Infinity;
    pts.forEach((p, i) => {
      const d = Math.abs(geo.x(p.t) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  let dragging = false;
  let frame = 0;
  let pendingX = 0;
  const move = () => {
    frame = 0;
    const i = nearest(pendingX);
    if (i !== active) {
      place(i);
      if (dragging && navigator.vibrate && !reduceMotion()) navigator.vibrate(6);
    }
  };
  const schedule = (e) => {
    pendingX = e.clientX;
    if (!frame) frame = requestAnimationFrame(move);
  };
  svg.addEventListener('pointerdown', (e) => {
    dragging = true;
    svg.classList.add('dragging');
    try {
      svg.setPointerCapture(e.pointerId);
    } catch (err) { /* older browsers */ }
    schedule(e);
  });
  svg.addEventListener('pointermove', (e) => {
    if (dragging || e.pointerType === 'mouse') schedule(e);
  });
  const end = () => {
    dragging = false;
    svg.classList.remove('dragging');
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const pts = series();
    const from = active < 0 ? pts.length - 1 : active;
    svg.classList.add('stepping');
    place(from + (e.key === 'ArrowRight' ? 1 : -1));
  });

  const ro = new ResizeObserver(() => {
    if (!geo || Math.abs(host.clientWidth - geo.W) > 2) render();
  });
  ro.observe(host);

  return {
    update(next) {
      const shown = data.whatif && data.whatif.length ? data.whatif : null;
      data = { ...data, ...next };
      cancelAnimationFrame(morphFrame);
      if (active >= series().length) active = series().length - 1;
      // Slide the what-if line to its new shape instead of snapping. A new change that
      // arrives mid-slide carries on from wherever the line currently is.
      if ('whatif' in next && drawn && !reduceMotion() && !document.hidden) {
        const target = data.whatif && data.whatif.length ? data.whatif : null;
        const from = shown || data.real;
        const to = target || data.real;
        const aligned = (target || shown) && from.length === to.length && from.every((p, i) => p.t === to[i].t);
        if (aligned && from.some((p, i) => Math.abs(p.percent - to[i].percent) > 0.01)) {
          const start = performance.now();
          const step = (now) => {
            const k = Math.min(1, (now - start) / 320);
            const eased = 1 - (1 - k) ** 3;
            data.whatif = k < 1 ? to.map((p, i) => ({ ...p, percent: from[i].percent + (p.percent - from[i].percent) * eased })) : target;
            render();
            if (k < 1) morphFrame = requestAnimationFrame(step);
          };
          data.whatif = from;
          render();
          morphFrame = requestAnimationFrame(step);
          return;
        }
      }
      render();
    },
    select(index) {
      svg.classList.add('stepping');
      place(index);
    },
    selectTime(t) {
      const pts = series();
      let best = -1;
      pts.forEach((p, i) => {
        if (p.t <= t) best = i;
      });
      if (best >= 0) this.select(best);
    },
    destroy() {
      ro.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(morphFrame);
    },
  };
}

// A tiny line for the class cards. Returns an SVG string.
export function sparkline(points, { width = 120, height = 34, whatif = false } = {}) {
  // The first few grades of a term swing wildly; leave them out so the trend is readable.
  if (points && points.length > 8) points = points.slice(3);
  if (!points || points.length < 2) return `<svg class="spark" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>`;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const lo = Math.min(...points.map((p) => p.percent));
  const hi = Math.max(...points.map((p) => p.percent));
  const span = hi - lo || 1;
  const x = (t) => 2 + ((t - t0) / (t1 - t0 || 1)) * (width - 4);
  const y = (v) => 3 + (1 - (v - lo) / span) * (height - 6);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.percent).toFixed(1)}`).join(' ');
  return `<svg class="spark${whatif ? ' is-whatif' : ''}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}
