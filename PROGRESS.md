# arena — Progress

**Status:** implemented (đã deploy; tác động Jev chưa đánh giá)
**Current task:** Bot Jev cho toàn bộ 20 bot, chạy thật trên Railway
**Next action:** Sau vài ngày, đọc bảng "Đối chiếu Bot gốc và Bot Jev" và chạy backtest để replay `jev-responses.jsonl`
**Blockers:** none

## Current task

Futures Arena (Node, không dependency; `engine.mjs`, `jev.mjs`, `server.mjs`, `web/`) chạy trên Railway project `arena` (Singapore, 1 vCPU / 1 GB, volume `/data`). Repo riêng tư github.com/quyendang/arena, push `main` thì Railway tự deploy. Hiện có 20 bot gốc + 20 bản sao Jev (`jev_<id>`), vốn 1.000 USDT mỗi bot, mùa 1 lưu ở `arena-v2.json`.

## Todo list

- [x] Giao diện A · Trường đua cho dashboard thật
- [x] 20 bot gốc (10 bot cũ + 10 bot tên tiếng Việt khung 15m), reset vốn 1.000 USDT
- [x] Bot Jev: bản sao cho mỗi bot gốc, Jev chỉ quyết định thoát sớm; đường đua tách 2 bảng
- [x] Ngân sách Jev 300 lượt/ngày (env `JEV_DAILY_BUDGET` trên Railway)
- [~] Đánh giá tác động của Jev: chưa có đủ phản hồi thật để replay
- [ ] (đề xuất, chưa được yêu cầu) gửi thêm ngữ cảnh cho Jev: xu hướng 1H, diễn biến BTC

## Constraints

- C-1: Jev chỉ quyết định thoát sớm (`HOLD` / `EXIT_EARLY`), đóng khi xác suất ≥ ngưỡng (mặc định 0,75); SL/TP/thanh lý luôn chạy trước và độc lập với API. source: user
- C-2: Bản sao dùng cùng chiến lược vào lệnh, sizing, ký quỹ, đòn bẩy, SL/TP của bot gốc; giữ nguyên hành vi bot gốc. source: user
- C-3: Gọi Jev sau khi nến 5m đóng, vị thế mở ≥ 10 phút, chỉ khi thay đổi đáng kể; tối đa 1 lần/15 phút/vị thế; gom request; ưu tiên vị thế gần SL/TP. source: user
- C-4: Key đọc từ `JEV_API_KEY` ở backend, không vào frontend/log/mã nguồn. source: user
- C-5: Backtest replay phản hồi Jev đã ghi; thiếu phản hồi thì ghi rõ "chưa đánh giá được tác động của Jev". source: user
- C-6: Tên bot mới bằng tiếng Việt; mỗi bot 1.000 USDT. source: user

## Decisions & notes

- D-1: Bản sao nằm chung mảng `BOTS` với cờ `jev`/`source`; tín hiệu lấy theo `source`. source: agent
- D-2: Sau khi Jev đóng sớm, khóa tín hiệu cùng chiều trên cặp đó cho tới khi tín hiệu gốc về 0 hoặc đảo chiều (`route()` trong engine). source: agent
- D-3: Độ mới phản hồi so với nến 5m đã đóng mới nhất (`lastClosedBar`), không dùng `state.processed` (chỉ cập nhật trong 90 giây đầu, từng gây bỏ nhầm phản hồi). source: agent
- D-4: Reset mùa bằng đổi file trạng thái sang `arena-v2.json`, giữ file cũ trên volume. source: agent
- D-5: `/api/arena` rút gọn đường vốn ≤ 200 điểm/bot và gửi sẵn `dayAgo`. source: agent
- Đã thử, đừng lặp lại: các bot đánh hồi (RSI-2, Bollinger fade, VWAP ±2σ, Volume Profile, Liquidity Grab, Delta) đều lỗ sau phí trên 3 giai đoạn 30 ngày; đòn bẩy cao làm tệ hơn.
- Đo trên 30 ngày dữ liệu thật: 20 bản sao tạo ~1.584 lượt Jev đủ điều kiện/ngày, ngân sách 300 vẫn chỉ phủ một phần.

## Verification

- `npm test`: 8/8 pass (2026-12-08), dữ liệu nến giả lập. Xem bản ghi verify.
- Một request thật tới Jev bằng key trên Railway trả EXIT_EARLY 0,82 (2026-12-08).
- Chưa đánh giá: hiệu quả thực của Jev (chưa có phản hồi đủ để replay).

## Files changed this session

engine.mjs, jev.mjs, server.mjs, web/index.html, web/style.css, web/app.js, test/jev.test.mjs, package.json, README.md, designs/futures-arena-redesign/*

## Blockers & issues

- Railway CLI đăng nhập bằng tài khoản "Hanh Le"; project `arena` nằm ở đó.
- So sánh gốc/Jev giữa mùa chưa hoàn toàn công bằng (15 bản sao mới bắt đầu từ 2026-12-08).

## Next up

1. Mở dashboard, xem bảng "Đối chiếu Bot gốc và Bot Jev" và số lượt Jev đã dùng; sau vài ngày chạy Backtest 7 ngày để xem phần replay.

## Changelog

| Date | Agent | Summary |
|---|---|---|
| 2026-12-09 | claude | Lưu trạng thái: dashboard A, 20 bot + 20 bản sao Jev, ngân sách 300, deploy Railway |

<!-- ai-switch:meta {"schema":2,"fpv":2,"baseline":"9681ef694dfd3345d5df0235f3388f978274a95a","fingerprint":"7a79c157d82f826a","branch":"main","worktree":"d3877112","session":null,"agent":"claude","updated":"2026-12-09T01:39:44.124Z","ended":true,"mode":"lite","id":"59efd1f78a"} -->
