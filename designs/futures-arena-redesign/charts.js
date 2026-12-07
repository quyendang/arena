// Vẽ canvas dùng chung: nến + đường vốn. Theme truyền vào từ từng prototype.
(function () {
  function setup(canvas) {
    const r = canvas.getBoundingClientRect(), d = devicePixelRatio || 1;
    canvas.width = Math.round(r.width * d); canvas.height = Math.round(r.height * d);
    const ctx = canvas.getContext('2d'); ctx.setTransform(d, 0, 0, d, 0, 0);
    return { ctx, w: r.width, h: r.height };
  }
  function grid(ctx, w, h, pad, min, max, t, fmt) {
    ctx.font = '11px ' + t.mono; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + (h - pad.t - pad.b) * i / 4, v = max - (max - min) * i / 4;
      ctx.strokeStyle = t.grid; ctx.lineWidth = 1; ctx.setLineDash(t.dash || []);
      ctx.beginPath(); ctx.moveTo(pad.l, Math.round(y) + .5); ctx.lineTo(w - pad.r, Math.round(y) + .5); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = t.text; ctx.fillText(fmt(v), w - pad.r + 8, y);
    }
  }
  window.drawCandles = function (canvas, data, t, hover) {
    const { ctx, w, h } = setup(canvas);
    const pad = { t: 12, r: 78, b: 8, l: 4 }, volH = h * 0.18, ch = h - volH - 6;
    const min = Math.min(...data.map(d => d.l)), max = Math.max(...data.map(d => d.h));
    const span = (max - min) || 1, lo = min - span * .06, hi = max + span * .06;
    const y = v => pad.t + (ch - pad.t) * (1 - (v - lo) / (hi - lo));
    grid(ctx, w, ch + pad.b, pad, lo, hi, t, fmt.price);
    const step = (w - pad.l - pad.r) / data.length, bw = Math.max(2, step * .62);
    const vmax = Math.max(...data.map(d => d.v));
    data.forEach((d, i) => {
      const x = pad.l + step * i + step / 2, up = d.c >= d.o, col = up ? t.up : t.down;
      ctx.globalAlpha = hover != null && hover !== i ? .55 : 1;
      ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + .5, y(d.h)); ctx.lineTo(Math.round(x) + .5, y(d.l)); ctx.stroke();
      const top = y(Math.max(d.o, d.c)), bh = Math.max(1, Math.abs(y(d.o) - y(d.c)));
      if (t.hollowUp && up) { ctx.fillStyle = t.bg; ctx.fillRect(x - bw / 2, top, bw, bh); ctx.strokeRect(x - bw / 2 + .5, top + .5, bw - 1, bh - 1); }
      else ctx.fillRect(x - bw / 2, top, bw, bh);
      ctx.globalAlpha = (hover != null && hover !== i ? .2 : .35);
      const vh = (d.v / vmax) * volH; ctx.fillRect(x - bw / 2, h - vh, bw, vh);
      ctx.globalAlpha = 1;
    });
    // đường giá hiện tại
    const last = data[data.length - 1], ly = y(last.c);
    ctx.strokeStyle = t.ink; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(pad.l, ly); ctx.lineTo(w - pad.r, ly); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = t.tag || t.ink; ctx.fillRect(w - pad.r + 2, ly - 10, pad.r - 4, 20);
    ctx.fillStyle = t.tagText || t.bg; ctx.font = '600 11px ' + t.mono; ctx.fillText(fmt.price(last.c), w - pad.r + 8, ly);
    if (hover != null) {
      const x = pad.l + step * hover + step / 2;
      ctx.strokeStyle = t.ink; ctx.globalAlpha = .35; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); ctx.globalAlpha = 1;
    }
    return { index: px => Math.max(0, Math.min(data.length - 1, Math.floor((px - pad.l) / step))) };
  };
  // series: [{values, color, width, alpha}]
  window.drawLines = function (canvas, series, t, opt = {}) {
    const { ctx, w, h } = setup(canvas);
    const pad = { t: 14, r: opt.noAxis ? 4 : 70, b: 10, l: 4 };
    const all = series.flatMap(s => s.values);
    let min = Math.min(...all), max = Math.max(...all);
    if (opt.base != null) { min = Math.min(min, opt.base); max = Math.max(max, opt.base); }
    const span = (max - min) || 1; min -= span * .08; max += span * .08;
    const n = series[0].values.length;
    const X = i => pad.l + (w - pad.l - pad.r) * i / (n - 1), Y = v => pad.t + (h - pad.t - pad.b) * (1 - (v - min) / (max - min));
    if (!opt.noAxis) grid(ctx, w, h, pad, min, max, t, fmt.int);
    if (opt.base != null) { ctx.strokeStyle = t.ink; ctx.globalAlpha = .4; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(pad.l, Y(opt.base)); ctx.lineTo(w - pad.r, Y(opt.base)); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
    for (const s of series) {
      ctx.globalAlpha = s.alpha ?? 1; ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 1.6; ctx.lineJoin = 'round';
      ctx.beginPath(); s.values.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)))); ctx.stroke();
      if (s.fill) {
        ctx.lineTo(X(n - 1), h); ctx.lineTo(X(0), h); ctx.closePath();
        const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, s.fill); g.addColorStop(1, 'transparent');
        ctx.fillStyle = g; ctx.fill();
      }
      if (s.dot) { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(X(n - 1), Y(s.values[n - 1]), 3.5, 0, 7); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  };
  window.sparkPath = function (values, w, h) {
    const min = Math.min(...values), max = Math.max(...values), n = values.length;
    return values.map((v, i) => (i ? 'L' : 'M') + (w * i / (n - 1)).toFixed(1) + ' ' + (h - 2 - (h - 4) * (v - min) / ((max - min) || 1)).toFixed(1)).join('');
  };
})();
