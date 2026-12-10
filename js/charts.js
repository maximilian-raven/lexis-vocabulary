// Small SVG chart builders. Each returns markup; hover tooltips use [data-tip].
// Colours come from CSS classes so light and dark themes are each tuned separately.

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function niceStep(max, count = 4) {
  const raw = Math.max(1, max) / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  const s = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  return Math.max(1, Math.round(s));
}

function axis(max, m, iw, ih) {
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step || step;
  let out = '';
  for (let v = 0; v <= top; v += step) {
    const y = m.t + ih - (v / top) * ih;
    out += `<line class="grid" x1="${m.l}" x2="${m.l + iw}" y1="${y}" y2="${y}"/>`;
    out += `<text class="tick" x="${m.l - 6}" y="${y + 4}" text-anchor="end">${v.toLocaleString('en')}</text>`;
  }
  return { top, svg: out };
}

function topRounded(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function xLabels(rows, m, band, ih, iw, fmt) {
  const every = Math.max(1, Math.ceil((rows.length * 44) / iw));
  return rows
    .map((r, i) => {
      if ((rows.length - 1 - i) % every) return '';
      const x = m.l + i * band + band / 2;
      return `<text class="tick" x="${x}" y="${m.t + ih + 18}" text-anchor="middle">${esc(fmt(r, i))}</text>`;
    })
    .join('');
}

/**
 * Stacked columns.
 * @param {{rows:object[], series:{key:string,name:string,cls:string}[], width:number, height?:number,
 *          label:(row)=>string, tip:(row)=>string, title:string}} o
 */
export function columns(o) {
  const { rows, series, width, height = 200, label, tip, title } = o;
  const m = { t: 12, r: 24, b: 28, l: 34 };
  const iw = Math.max(40, width - m.l - m.r);
  const ih = height - m.t - m.b;
  const sums = rows.map((r) => series.reduce((a, s) => a + (r[s.key] || 0), 0));
  const { top, svg: grid } = axis(Math.max(...sums, 1), m, iw, ih);
  const band = iw / rows.length;
  const bw = Math.min(24, Math.max(3, band * 0.68));
  let marks = '';
  rows.forEach((r, i) => {
    const x = m.l + i * band + (band - bw) / 2;
    let y0 = m.t + ih;
    const visible = series.filter((s) => (r[s.key] || 0) > 0);
    visible.forEach((s, j) => {
      const h = ((r[s.key] || 0) / top) * ih;
      const gap = j > 0 ? 2 : 0;
      const isTop = j === visible.length - 1;
      const hh = Math.max(1, h - gap);
      const y = y0 - h;
      marks += isTop
        ? `<path class="${s.cls}" d="${topRounded(x, y, bw, hh, 4)}"/>`
        : `<rect class="${s.cls}" x="${x}" y="${y}" width="${bw}" height="${hh}"/>`;
      y0 = y;
    });
    marks += `<rect class="hit" x="${m.l + i * band}" y="${m.t}" width="${band}" height="${ih}" data-tip="${esc(tip(r))}"/>`;
  });
  return `<svg class="chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
    ${grid}<line class="baseline" x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}"/>
    ${marks}${xLabels(rows, m, band, ih, iw, label)}</svg>`;
}

/** Lines with an end dot and an end label per series. */
export function lines(o) {
  const { rows, series, width, height = 200, label, tip, title } = o;
  const m = { t: 14, r: 92, b: 28, l: 34 };
  const iw = Math.max(40, width - m.l - m.r);
  const ih = height - m.t - m.b;
  const max = Math.max(1, ...rows.flatMap((r) => series.map((s) => r[s.key] || 0)));
  const { top, svg: grid } = axis(max, m, iw, ih);
  const step = rows.length > 1 ? iw / (rows.length - 1) : 0;
  const px = (i) => m.l + i * step;
  const py = (v) => m.t + ih - (v / top) * ih;
  let paths = '';
  const ends = [];
  for (const s of series) {
    const d = rows.map((r, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(r[s.key] || 0).toFixed(1)}`).join('');
    paths += `<path class="line ${s.cls}" d="${d}"/>`;
    const last = rows.length - 1;
    const v = rows[last]?.[s.key] || 0;
    ends.push({ s, x: px(last), y: py(v), v });
  }
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 16) ends[i].ly = ends[i - 1].y + 16;
  let dots = '';
  for (const e of ends) {
    dots += `<circle class="dot ${e.s.cls}" cx="${e.x}" cy="${e.y}" r="4.5"/>`;
    dots += `<text class="end-label" x="${e.x + 10}" y="${(e.ly ?? e.y) + 4}">${e.v} ${esc(e.s.name)}</text>`;
  }
  const hits = rows
    .map((r, i) => `<rect class="hit" x="${px(i) - step / 2}" y="${m.t}" width="${Math.max(step, 4)}" height="${ih}" data-tip="${esc(tip(r))}"/>`)
    .join('');
  const labels = rows
    .map((r, i) => {
      const every = Math.max(1, Math.ceil((rows.length * 44) / iw));
      if ((rows.length - 1 - i) % every) return '';
      return `<text class="tick" x="${px(i)}" y="${m.t + ih + 18}" text-anchor="middle">${esc(label(r))}</text>`;
    })
    .join('');
  return `<svg class="chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
    ${grid}${paths}${dots}${labels}${hits}</svg>`;
}

/** Calendar heatmap: one column per week, rows Monday–Sunday. */
export function heatmap({ counts, keys, width, title, tip }) {
  const cell = 12;
  const gap = 3;
  const left = 26;
  const weeks = Math.max(8, Math.min(53, Math.floor((width - left) / (cell + gap))));
  const days = keys.slice(-weeks * 7);
  const lastDate = new Date(`${days[days.length - 1]}T12:00:00`);
  const lastDow = (lastDate.getDay() + 6) % 7; // 0 = Monday
  const totalCells = (weeks - 1) * 7 + lastDow + 1;
  const shown = keys.slice(-totalCells);
  const level = (n) => (n === 0 ? 0 : n < 10 ? 1 : n < 25 ? 2 : n < 50 ? 3 : 4);
  let rects = '';
  shown.forEach((k, i) => {
    const col = Math.floor(i / 7);
    const row = i % 7;
    const n = counts[k] || 0;
    rects += `<rect class="heat h${level(n)}" x="${left + col * (cell + gap)}" y="${row * (cell + gap)}" width="${cell}" height="${cell}" rx="2.5" data-tip="${esc(tip(k, n))}"/>`;
  });
  const labels = ['Mon', '', 'Wed', '', 'Fri', '', '']
    .map((d, i) => (d ? `<text class="tick" x="0" y="${i * (cell + gap) + cell - 2}">${d}</text>` : ''))
    .join('');
  const h = 7 * (cell + gap);
  const w = left + weeks * (cell + gap);
  return `<svg class="chart" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">${labels}${rects}</svg>`;
}
