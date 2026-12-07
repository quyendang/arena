// Mock data dùng chung cho 2 prototype. Hình dạng gần giống /api/arena.
// ponytail: dữ liệu giả có seed cố định, thay bằng fetch('/api/arena') khi triển khai.
(function () {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const BOTS = [
    ['atlas', 'Atlas', 'EMA Crossover', 'Theo xu hướng khi EMA 9 cắt EMA 26.', 3],
    ['bastion', 'Bastion', 'Donchian Breakout', 'Theo cú phá đỉnh hoặc đáy của 20 nến trước.', 4],
    ['ranger', 'Ranger', 'EMA Trend Pullback', 'Khi ADX > 25, chờ giá hồi về EMA 50 rồi lấy lại EMA 21.', 3],
    ['kumo', 'Kumo', 'Ichimoku TK Cross', 'Tenkan cắt Kijun khi giá đã ở ngoài mây Ichimoku.', 3],
    ['ember', 'Ember', 'Heikin-Ashi Trend', 'Nến Heikin-Ashi đổi màu sau 3 nến ngược, cùng hướng EMA 200.', 3],
    ['summit', 'Summit', '1H EMA 9/21 Cross', 'Gộp nến thành khung 1 giờ, giao dịch khi EMA 9 cắt EMA 21.', 3],
    ['meridian', 'Meridian', 'MACD + EMA 200', 'MACD cắt đường tín hiệu cùng phía EMA 200, chỉ khi ADX > 25.', 3],
    ['blackout', 'Blackout', 'Volatility Squeeze', 'Theo cú bung biên sau khi Bollinger nén vào Keltner.', 9],
    ['thrust', 'Thrust', 'Volume Thrust', 'Theo nến thân dài với khối lượng gấp 2,5× trung bình.', 8],
    ['nomad', 'Nomad', 'Turtle 55 Breakout', 'Phá đỉnh/đáy 55 nến cùng hướng EMA 50/200.', 6],
  ];
  // Bảng màu tươi, mỗi bot một màu riêng, đủ tương phản trên nền sáng
  const COLORS = ['#ff5a36', '#1f6bff', '#00a37a', '#ffb800', '#8b5cf6', '#ff3d81', '#00b3c7', '#e1306c', '#111111', '#7ac70c'];
  const N = 180;
  const bots = BOTS.map(([id, name, strategy, description, leverage], i) => {
    const drift = (rnd() - 0.45) * 0.0012 * (i >= 7 ? 2 : 1);
    const vol = (i >= 7 ? 0.009 : 0.004);
    let eq = 10000;
    const equity = [10000];
    for (let t = 1; t < N; t++) { eq *= 1 + drift + (rnd() - 0.5) * vol; equity.push(eq); }
    const trades = 20 + Math.floor(rnd() * 60);
    return {
      id, name, strategy, description, leverage, color: COLORS[i], crazy: i >= 7,
      equity, value: eq, roi: (eq / 10000 - 1) * 100,
      trades, winRate: 38 + rnd() * 30, drawdown: -(2 + rnd() * (i >= 7 ? 22 : 9)),
      margin: Math.round(800 + rnd() * 3000), open: Math.floor(rnd() * 5),
      prev: 0,
    };
  });
  bots.forEach(b => (b.roi24 = (b.equity[N - 1] / b.equity[N - 25] - 1) * 100));
  const ranked = [...bots].sort((a, b) => b.value - a.value);
  // vị trí hôm qua để hiện mũi tên lên/xuống hạng
  const yesterday = [...bots].sort((a, b) => b.equity[N - 25] - a.equity[N - 25]);
  ranked.forEach((b, i) => (b.move = yesterday.indexOf(b) - i));

  const PAIRS = [
    ['BTCUSDT', 98420.5], ['ETHUSDT', 3912.4], ['SOLUSDT', 231.82], ['XRPUSDT', 2.4417], ['DOGEUSDT', 0.40812],
    ['BNBUSDT', 712.3], ['SUIUSDT', 4.6021], ['ADAUSDT', 1.1203], ['LINKUSDT', 27.41], ['AVAXUSDT', 51.07],
  ].map(([s, p]) => ({ symbol: s, base: s.replace('USDT', ''), price: p, change: (rnd() - 0.45) * 9, volume: 0.4 + rnd() * 18 }));

  function candles(pair, count = 96) {
    let p = pair.price * (1 - pair.change / 100);
    const out = [];
    for (let i = 0; i < count; i++) {
      const o = p, c = o * (1 + (rnd() - 0.48) * 0.012);
      const h = Math.max(o, c) * (1 + rnd() * 0.004), l = Math.min(o, c) * (1 - rnd() * 0.004);
      out.push({ o, h, l, c, v: 0.3 + rnd() });
      p = c;
    }
    const k = pair.price / p; // khớp giá cuối với giá hiện tại
    out.forEach(x => { x.o *= k; x.h *= k; x.l *= k; x.c *= k; });
    return out;
  }

  const KINDS = [['open', 'Mở vị thế'], ['take', 'Chốt lời'], ['stop', 'Dừng lỗ'], ['reverse', 'Đảo chiều'], ['liquidation', 'Thanh lý']];
  const events = Array.from({ length: 24 }, (_, i) => {
    const b = bots[Math.floor(rnd() * 10)], p = PAIRS[Math.floor(rnd() * 10)];
    const k = KINDS[Math.min(4, Math.floor(rnd() * rnd() * 5.5))];
    const side = rnd() > 0.5 ? 1 : -1;
    const pnl = k[0] === 'open' ? null : (k[0] === 'take' ? 1 : k[0] === 'reverse' ? (rnd() - 0.5) * 2 : -1) * (20 + rnd() * 180) * (k[0] === 'liquidation' ? 4 : 1);
    const m = i * 7 + Math.floor(rnd() * 6);
    return { bot: b, pair: p, kind: k[0], label: k[1], side, pnl, lev: b.leverage, minutesAgo: m, price: p.price * (1 + (rnd() - 0.5) * 0.01) };
  });
  const positions = Array.from({ length: 11 }, () => {
    const b = bots[Math.floor(rnd() * 10)], p = PAIRS[Math.floor(rnd() * 10)];
    const pnlPct = (rnd() - 0.45) * 30;
    return { bot: b, pair: p, side: rnd() > 0.5 ? 1 : -1, lev: b.leverage, margin: 400 + Math.round(rnd() * 600), entry: p.price * (1 - pnlPct / 1000), pnlPct };
  });

  const REASONS = [['take', 'Chốt lời'], ['stop', 'Dừng lỗ'], ['reverse', 'Đảo chiều']];
  bots.forEach(b => {
    b.history = Array.from({ length: 8 + Math.floor(rnd() * 22) }, (_, i) => {
      const p = PAIRS[Math.floor(rnd() * 10)], side = rnd() > 0.5 ? 1 : -1, r = REASONS[Math.floor(rnd() * 3)];
      const move = (r[0] === 'take' ? 1 : r[0] === 'stop' ? -0.5 : rnd() - 0.5) * 0.05;
      const entry = p.price * (1 + (rnd() - 0.5) * 0.06), margin = 600 + Math.round(rnd() * 400);
      return { pair: p, side, lev: b.leverage, entry, exit: entry * (1 + side * move), margin, reason: r[1], kind: r[0],
        pnl: margin * b.leverage * move - margin * b.leverage * 0.0014, hoursAgo: i * 5 + Math.floor(rnd() * 5) };
    });
  });
  const start = new Date('2026-12-01T00:00:00+07:00'), end = new Date('2027-01-01T00:00:00+07:00');
  window.ARENA = { bots, ranked, pairs: PAIRS, candles, events, positions, season: { number: 4, start, end } };

  const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
  window.fmt = {
    cash: n => nf.format(n),
    int: n => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(n),
    pct: n => (n > 0 ? '+' : n < 0 ? '−' : '') + nf.format(Math.abs(n)) + '%',
    signed: n => (n > 0 ? '+' : n < 0 ? '−' : '') + nf.format(Math.abs(n)),
    price: n => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: n >= 100 ? 2 : n >= 1 ? 4 : 5, minimumFractionDigits: n >= 100 ? 2 : 0 }).format(n),
    ago: m => (m < 1 ? 'vừa xong' : m < 60 ? m + ' phút' : Math.floor(m / 60) + ' giờ'),
  };
})();
