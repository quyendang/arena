# Futures Arena

Đấu trường mô phỏng cho 21 bot trên Binance USDⓈ-M Futures. Chạy bằng Node.js 22 trở lên với `npm start`, sau đó mở `http://localhost:3000`. Mã ứng dụng dùng các thư viện chuẩn của runtime.

- `PORT` đặt cổng HTTP, mặc định 3000.
- `ARENA_DATA_DIR` đặt thư mục lưu mùa giải khi chạy cục bộ. Trên Railway, gắn một volume vào `/data` và chạy một replica. Ứng dụng tự nhận `RAILWAY_VOLUME_MOUNT_PATH`.
- `BINANCE_FUTURES_URL` mặc định là `https://fapi.binance.com`. Nguồn phải phục vụ các endpoint Binance USDⓈ-M Futures công khai. Ứng dụng không yêu cầu API key.
- `/health` cho biết tiến trình, nguồn giá và trạng thái cấu hình lưu trữ.

Vốn đầu mùa là 1.000 USDT ảo mỗi bot. Mùa kéo dài một tháng theo lịch Việt Nam. Mỗi mùa dùng top 10 hợp đồng USDT perpetual theo khối lượng 24 giờ lúc khai mạc. Mỗi bot giới hạn bốn vị thế, 400 USDT tổng ký quỹ, 100 USDT mỗi vị thế và 10× đòn bẩy. Ký quỹ mô phỏng cô lập. Phí 0,05%, trượt giá 0,02% mỗi chiều và ký quỹ duy trì 0,5%. Funding, sổ lệnh và bậc ký quỹ động không được mô phỏng.

Bot phân tích 72 giờ nến 5 phút đã đóng; 10 bot tên tiếng Việt gộp thành nến 15 phút và 1 giờ. Đấu trường dùng giá mark mới để quản lý vị thế và khớp các tín hiệu. Backtest khớp theo giá mở nến tiếp theo, tính stop trước take nếu cùng bị chạm, và kết thúc bằng giá đóng cửa của nến cuối. Backtest chọn danh sách cặp từ mùa hiện tại. Dữ liệu khi nguồn kết nối gián đoạn được đánh dấu trên dashboard, và bot tạm ngừng xử lý các cặp thiếu giá mark mới.

## Cu Tý 1993 — autonomous paper trader

Arena live có 20 bot gốc và Cu Tý 1993. Backtest chạy 20 bot gốc. Cu Tý luôn được hiển thị ở dòng đầu trong bảng Bot gốc & AI tự chủ, với thứ hạng theo ROI thực tế. Khi cập nhật, mùa hiện tại và tài khoản của 21 bot được giữ theo ID. Kết quả các mùa đã chốt vẫn được lưu. Cu Tý phân tích nến 5m/15m từ lịch sử 72 giờ và 300 nến đã đóng cho mỗi khung 1h/4h. Hai khung lớn tải trực tiếp từ Binance, lưu đệm và chỉ bổ sung khi có nến mới. Nếu chưa tải được, bot dùng phần lịch sử có thể tổng hợp từ nến 5m. Chỉ báo thiếu dữ liệu là null. Cu Tý tự chọn coin, Long/Short, thời điểm, sizing, SL/TP, giữ lệnh, đóng từng phần, tăng vị thế và điều chỉnh bảo vệ. OpenAI proxy dùng Chat Completions JSON schema; INSPECT cho phép đọc thêm nến của một coin với tối đa một lần gọi bổ sung. Jev phản biện OPEN/ADD/MODIFY; từ chối hoặc API lỗi không được tăng rủi ro. Đóng/giảm vị thế không phụ thuộc Jev. Không đặt lệnh thật.

Railway Variables (không commit khóa):
- OPENAI_API_KEY: bắt buộc; JEV_API_KEY dùng để Jev phản biện riêng cho Cu Tý. Các biến tùy chọn gồm JEV_API_URL, JEV_MODEL và JEV_TIMEOUT_MS.
- OPENAI_BASE_URL=https://ai.thaybinh.vn/v1
- OPENAI_MODEL=gpt-6.2-sol
- OPENAI_PROTOCOL=chat (hoặc responses nếu proxy chỉ hỗ trợ Responses API).
- OPENAI_JSON_MODE=object nếu Chat Completions proxy chỉ hỗ trợ JSON object thay vì schema; local validator vẫn bắt buộc. OPENAI_TOKEN_FIELD=max_tokens nếu proxy không hỗ trợ max_completion_tokens.
- CUTY_ENABLED=0: tắt phân tích AI; protection vẫn chạy.
- CUTY_DAILY_BUDGET=72: giới hạn lượt gọi OpenAI/ngày theo giờ VN, bao gồm INSPECT.
- CUTY_MAX_OUTPUT_TOKENS=2500, CUTY_FLAT_MINUTES=30, CUTY_ACTIVE_MINUTES=10.
- Risk cap mặc định 25 USDT/lệnh, 80 USDT/tổng vị thế dựa trên SL và chi phí mô phỏng; gap có thể vượt cap. Giữ giới hạn 100 margin/vị thế, 400 tổng, 4 vị thế, 10x. Không xóa SL.

Decision journal, bài học và lịch đánh thức lưu cùng arena-v2.json trên volume; cuty-decisions.jsonl lưu snapshot và quyết định. Đánh giá bất đồng bộ, bỏ phản hồi quá 90 giây, nến/position thay đổi, giá lệch >0,3% hoặc hết mùa. Watch price kích hoạt đánh giá chứ không phải limit order. Partial exit tính là một lần đóng trong thống kê. Chưa hỗ trợ order book/OI/funding, limit order, replay AI hay trailing tự động. Không diễn giải kết quả live như chứng minh lợi nhuận. API cost ngoài vốn paper; đặt spending limit tại proxy. Khi thiếu key bot hiển thị disabled và không gọi API. Proxy phải hỗ trợ JSON output theo schema hoặc chế độ object; nếu không, request thất bại an toàn. Không gửi khóa trong mã nguồn hay context AI.


## Thông báo Pushover

Trong Railway Variables, đặt `PUSHOVER_APP_TOKEN` bằng API token của ứng dụng Pushover và `PUSHOVER_USER_KEY` bằng User Key của người nhận. Cần có cả hai biến để bật thông báo. Xem [Pushover Message API](https://pushover.net/api).

Thông báo vị thế Long dùng âm `pnl`, vị thế Short dùng âm `cash`. Cả hai là âm tùy chỉnh trên tài khoản Pushover sở hữu API token.

Thông báo áp dụng cho lệnh mô phỏng của Cu Tý 1993, gồm mở hoặc tăng vị thế, đóng một phần hoặc toàn bộ, SL, TP, thanh lý và tất toán cuối mùa. Tin nhắn có cặp, hướng, giá khớp và PnL sau phí khi có. Hàng đợi nằm trong trạng thái mùa. Lỗi mạng và lỗi máy chủ được thử lại tối đa ba lần. Lỗi gửi không ảnh hưởng giao dịch mô phỏng.

## Backtest riêng cho Cu Tý 1993

Backtest độc lập dùng đúng 3 ngày nến BTCUSDT perpetual khung 5 phút của Binance. 66 nến đầu (5 giờ 30 phút) nằm trong cửa sổ để khởi tạo chỉ báo. Sau đó bot phân tích 399 lần, mỗi lần thêm 2 nến đã đóng vào lịch sử. Khung H1 và H4 có 300 nến đã đóng trước thời điểm bắt đầu, sau đó dùng cửa sổ cuốn 300 nến. Nến khởi tạo H1/H4 chỉ phục vụ chỉ báo. Giao dịch và đường vốn nằm trong 3 ngày kiểm thử. Danh mục và bài học được giữ qua từng lượt.

Lệnh được khớp theo giá mở cửa nến kế tiếp. SL/TP được kiểm tra trên từng nến 5 phút bằng quy tắc backtest của Arena. Mô phỏng dùng dữ liệu OHLCV theo nến, nên đường đi giá bên trong một nến và diễn biến giá mark thực tế có thể khác.

```sh
npm run backtest:cuty
npm run backtest:cuty -- --end 2026-12-15T22:20:00+07:00 --run
```

Lệnh đầu chỉ xem trước cửa sổ và số lần gọi. Lệnh có `--run` cần `OPENAI_API_KEY` và `JEV_API_KEY`, dùng cấu hình model của Cu Tý. Một lượt chạy mới có 399 lượt gọi OpenAI chính, tối đa thêm 399 lượt INSPECT và 399 lượt Jev nếu có đề xuất cần phản biện. Backtest có chi phí API riêng và không dùng ngân sách ngày của Arena live.

Kết quả JSON ở `data/cuty-backtests/` (hoặc thư mục do `ARENA_DATA_DIR` chỉ định), gồm đường vốn, ROI, drawdown, giao dịch, quyết định và số lượt gọi API. Chạy lại với cùng `--end` sau khi bị gián đoạn để tiếp tục từ lượt đã lưu. Báo cáo dùng dữ liệu H1/H4 cũ vẫn được giữ, còn lượt chạy theo bộ dữ liệu mới lưu trong tệp v2 riêng. Lượt đang chạy dở có thể gọi lại API. Nếu tiến trình buộc phải dừng mà còn tệp `.lock`, chỉ xóa tệp đó sau khi xác nhận tiến trình đã thoát. Backtest không cập nhật tài khoản live và không gửi Pushover.

Để chạy từ tab **Backtest** trên web, đặt `CUTY_BACKTEST_ADMIN_TOKEN` thành một chuỗi bí mật riêng trên Railway. Nhập chuỗi đó ở mục **Backtest Cu Tý 1993** để bắt đầu hoặc tiếp tục. Trang tự cập nhật tiến độ và nhật ký gồm thời điểm mô phỏng, quyết định, lý do, kết quả và phản biện Jev. Người xem trang có thể đọc nhật ký gần nhất. Chỉ người có mã quản trị mới có thể bắt đầu lượt chạy. Nút **Dừng backtest** hủy yêu cầu đang chờ và giữ các lượt đã hoàn tất. Bấm **Tiếp tục backtest** để đánh giá lại từ lượt đang dở. Nhà cung cấp có thể đã tính phí yêu cầu gửi trước khi dừng. Trong tab đã khởi chạy, mã chỉ được giữ trong bộ nhớ để bấm Dừng. Sau khi tải lại trang, cần nhập lại mã.
