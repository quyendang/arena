# Futures Arena

Đấu trường mô phỏng cho 21 bot trên Binance USDⓈ-M Futures. Chạy bằng Node.js 22 trở lên với `npm start`, sau đó mở `http://localhost:3000`. Mã ứng dụng dùng các thư viện chuẩn của runtime.

- `PORT` đặt cổng HTTP, mặc định 3000.
- `ARENA_DATA_DIR` đặt thư mục lưu mùa giải khi chạy cục bộ. Trên Railway, gắn một volume vào `/data` và chạy một replica. Ứng dụng tự nhận `RAILWAY_VOLUME_MOUNT_PATH`.
- `BINANCE_FUTURES_URL` mặc định là `https://fapi.binance.com`. Nguồn phải phục vụ các endpoint Binance USDⓈ-M Futures công khai. Ứng dụng không yêu cầu API key.
- `/health` cho biết tiến trình, nguồn giá và trạng thái cấu hình lưu trữ.

Vốn đầu mùa là 1.000 USDT ảo mỗi bot. Mùa kéo dài một tháng theo lịch Việt Nam. Mỗi mùa dùng top 10 hợp đồng USDT perpetual theo khối lượng 24 giờ lúc khai mạc. Mỗi bot giới hạn bốn vị thế, 400 USDT tổng ký quỹ, 100 USDT mỗi vị thế và 10× đòn bẩy. Ký quỹ mô phỏng cô lập. Phí 0,05%, trượt giá 0,02% mỗi chiều và ký quỹ duy trì 0,5%. Funding, sổ lệnh và bậc ký quỹ động không được mô phỏng.

Bot phân tích 72 giờ nến 5 phút đã đóng; 10 bot tên tiếng Việt gộp thành nến 15 phút và 1 giờ. Đấu trường dùng giá mark mới để quản lý vị thế và khớp các tín hiệu. Backtest khớp theo giá mở nến tiếp theo, tính stop trước take nếu cùng bị chạm, và kết thúc bằng giá đóng cửa của nến cuối. Backtest chọn danh sách cặp từ mùa hiện tại. Dữ liệu khi nguồn kết nối gián đoạn được đánh dấu trên dashboard, và bot tạm ngừng xử lý các cặp thiếu giá mark mới.

## Cu Tý 1993 V3

Arena live có 20 bot gốc và Cu Tý 1993. Backtest chạy 20 bot gốc. Cu Tý luôn được hiển thị ở dòng đầu trong bảng Bot gốc & AI tự chủ, với thứ hạng theo ROI thực tế. Khi cập nhật, mùa hiện tại và tài khoản của 21 bot được giữ theo ID. Kết quả các mùa đã chốt vẫn được lưu. Cu Tý phân tích nến 5m/15m từ lịch sử 72 giờ và 300 nến đã đóng cho mỗi khung 1h/4h. Hai khung lớn tải trực tiếp từ Binance, lưu đệm và chỉ bổ sung khi có nến mới. Nếu chưa tải được, bot dùng phần lịch sử có thể tổng hợp từ nến 5m. Chỉ báo thiếu dữ liệu là null. Cu Tý tự chọn coin, Long/Short, thời điểm, sizing, SL/TP, giữ lệnh, đóng từng phần, tăng vị thế và điều chỉnh bảo vệ. OpenAI proxy dùng Chat Completions JSON schema; INSPECT cho phép đọc thêm nến của một coin với tối đa một lần gọi bổ sung. Jev phản biện OPEN/ADD/MODIFY; từ chối hoặc API lỗi không được tăng rủi ro. Đóng/giảm vị thế không phụ thuộc Jev. Không đặt lệnh thật.

Railway Variables (không commit khóa):
- OPENAI_API_KEY: bắt buộc; JEV_API_KEY dùng để Jev phản biện riêng cho Cu Tý. Các biến tùy chọn gồm JEV_API_URL, JEV_MODEL và JEV_TIMEOUT_MS.
- OPENAI_BASE_URL=https://ai.thaybinh.vn/v1
- OPENAI_MODEL=gpt-6.2-sol
- OPENAI_PROTOCOL=chat (hoặc responses nếu proxy chỉ hỗ trợ Responses API).
- OPENAI_JSON_MODE=object nếu Chat Completions proxy chỉ hỗ trợ JSON object thay vì schema; local validator vẫn bắt buộc. OPENAI_TOKEN_FIELD=max_tokens nếu proxy không hỗ trợ max_completion_tokens.
- CUTY_ENABLED=0: tắt phân tích AI; protection vẫn chạy.
- CUTY_DAILY_BUDGET=72: giới hạn lượt gọi OpenAI/ngày theo giờ VN, bao gồm INSPECT.
- CUTY_MAX_OUTPUT_TOKENS=2500. V3 bỏ giới hạn lịch cũ CUTY_FLAT_MINUTES và CUTY_ACTIVE_MINUTES.
- Risk cap mặc định 25 USDT/lệnh, 80 USDT/tổng vị thế dựa trên SL và chi phí mô phỏng; gap có thể vượt cap. Giữ giới hạn 100 margin/vị thế, 400 tổng, 4 vị thế, 10x. Không xóa SL.

OpenAI tự hẹn sau 5–60 phút, mặc định 10 phút khi lịch không hợp lệ. AI có thể hẹn xem sớm khi chạm giá. Live ghi nhận các cực trị giá mark giữa các lần phân tích và kiểm tra khi có nến mới đủ độ tươi. Chạm mốc đánh thức AI một lần. AI xác nhận riêng các điều kiện khác trước khi đề xuất giao dịch. Hết ngân sách ngày thì AI chờ đến 0 giờ Việt Nam. SL, TP và thanh lý vẫn được xử lý.

Mỗi lượt nhận tối đa 6 quyết định gần nhất, 20 bài học và các kịch bản còn hiệu lực. Mỗi cặp có tối đa một kịch bản Long và một Short. AI có thể cập nhật tối đa 4 kịch bản mỗi lần, tự đặt thời hạn từ 5 phút đến 72 giờ. Kịch bản đã xác nhận được ghi nhận một lần và kết thúc khi vào lệnh thành công, bị hủy hoặc hết hạn. Jev cần chọn APPROVE với xác suất phê duyệt từ 80% để mở hoặc tăng vị thế. Tỷ lệ này phản ánh quyết định duyệt, không dự báo xác suất thắng.

Nhật ký, kịch bản, bài học và lịch đánh thức lưu cùng `arena-v2.json` trên volume. `cuty-decisions.jsonl` lưu dữ liệu quan sát và quyết định. Đánh giá bất đồng bộ, bỏ phản hồi quá 90 giây, nến/position thay đổi, giá lệch >0,3% hoặc hết mùa. Watch price kích hoạt đánh giá chứ không phải limit order. Partial exit tính là một lần đóng trong thống kê. Chưa hỗ trợ order book/OI/funding, limit order, replay AI hay trailing tự động. Không diễn giải kết quả live như chứng minh lợi nhuận. API cost ngoài vốn paper; đặt spending limit tại proxy. Khi thiếu key bot hiển thị disabled và không gọi API. Proxy phải hỗ trợ JSON output theo schema hoặc chế độ object; nếu không, request thất bại an toàn. Không gửi khóa trong mã nguồn hay context AI.


## Thông báo Pushover

Trong Railway Variables, đặt `PUSHOVER_APP_TOKEN` bằng API token của ứng dụng Pushover và `PUSHOVER_USER_KEY` bằng User Key của người nhận. Cần có cả hai biến để bật thông báo. Xem [Pushover Message API](https://pushover.net/api).

Thông báo vị thế Long dùng âm `pnl`, vị thế Short dùng âm `cash`. Cả hai là âm tùy chỉnh trên tài khoản Pushover sở hữu API token.

Thông báo áp dụng cho lệnh mô phỏng của Cu Tý 1993, gồm mở hoặc tăng vị thế, đóng một phần hoặc toàn bộ, SL, TP, thanh lý và tất toán cuối mùa. Tin nhắn có cặp, hướng, giá khớp và PnL sau phí khi có. Hàng đợi nằm trong trạng thái mùa. Lỗi mạng và lỗi máy chủ được thử lại tối đa ba lần. Lỗi gửi không ảnh hưởng giao dịch mô phỏng.

## Backtest riêng cho Cu Tý 1993

**3 ngày gần nhất** dùng BTCUSDT perpetual trên Binance. Hệ thống tải thêm 864 nến M5 trước kỳ test để tính chỉ báo M5, M15 và thống kê 24 giờ. H1 và H4 có 300 nến đã đóng trước mỗi lần phân tích. Chỉ 864 nến M5 trong kỳ mới được dùng để giao dịch. Mỗi nến đóng, hệ thống kiểm tra lịch của AI và các mốc giá do AI đặt. Lịch lẻ được xét tại mốc đóng nến M5 kế tiếp. Tiến độ hiển thị theo thời gian thị trường đã mô phỏng.

**Kỳ 399 lượt** dùng báo cáo V2 đã hoàn thành lúc 23:20 ngày 15/12/2026 giờ Việt Nam trên volume. Chọn **Chạy lại kỳ dữ liệu cũ** để chỉ chạy V3. Dùng lại nến gốc, bổ sung lịch sử M5 trước kỳ và bắt đầu giao dịch từ lần đánh giá đầu tiên của V2 lúc 04:50 ngày 13/12/2026. Phần khởi tạo 5 giờ 30 phút của V2 không tính vào số ngày giao dịch khi so sánh. Nếu thiếu báo cáo V2 tương ứng, tùy chọn này sẽ ẩn. Hai phiên bản có thể có số lượt và thời điểm đánh giá khác nhau.

Backtest khớp theo giá mở nến kế tiếp. Mỗi nến M5 đều được kiểm tra SL, TP và thanh lý, kể cả khi AI chưa đến lịch. Nếu một nến chạm cả SL và TP, ưu tiên SL theo quy tắc Arena. Với OPEN hợp lệ bị Jev từ chối hoặc dưới 80%, mô phỏng riêng từng vị thế với SL/TP ban đầu đến khi đóng hoặc cuối kỳ. PnL giả định tính phí và trượt giá, có thể gồm các lệnh chồng thời gian và không được cộng vào ROI. Đề xuất sai giới hạn, giá đã lệch quá mức hoặc lỗi Jev không được đưa vào nhóm này. Tỷ lệ thắng và PnL trung bình của V3 tính trên vị thế đã đóng hoàn toàn, gồm các lần giảm khối lượng.

### Chạy trên web

Đặt `CUTY_BACKTEST_ADMIN_TOKEN` riêng trên Railway. Chọn kỳ trong tab **Backtest**, nhập mã quản trị để chạy, dừng hoặc tiếp tục. Đóng trang vẫn chạy nền. Tải lại trang cần nhập lại mã để điều khiển. Lượt đã hoàn tất được lưu trên volume, gồm lịch đánh giá, kịch bản và các lệnh giả định. Khi dừng giữa lần gọi AI, nhà cung cấp có thể đã tính phí và lần tiếp tục sẽ đánh giá lại từ mốc dở dang.

`GET /api/cuty/backtest?page=1` trả trạng thái, báo cáo và nhật ký công khai. Thêm `mode=latest` hoặc `mode=reference` để chọn kỳ. Lượt đang chạy được ưu tiên hiển thị. `POST` cùng đường dẫn dùng Bearer token quản trị, `mode` và `action=start|stop|resume`. Khi dừng hay tiếp tục, gửi thêm `end` của lượt đang xem theo mili giây.

### Chạy qua CLI

```sh
npm run backtest:cuty
npm run backtest:cuty -- --end 2026-12-15T22:20:00+07:00 --run
npm run backtest:cuty -- --reference --run
```

Bỏ `--run` để xem trước. Lệnh chạy cần `OPENAI_API_KEY` và `JEV_API_KEY`. Nếu cứ 10 phút đánh giá một lần, kỳ 3 ngày đầy đủ có 432 lượt. Tối đa 864 lượt, mỗi lượt một lần gọi OpenAI, có thể thêm một lần INSPECT và một lần Jev, chưa tính yêu cầu phải thử lại. Chi phí tách khỏi ngân sách live. Backtest không gửi Pushover và không thay đổi tài khoản live.

Tệp nằm trong `cuty-backtests/` dưới thư mục dữ liệu của ứng dụng. V3 lưu riêng hai chế độ, giữ nguyên báo cáo V1/V2. Chạy lại với cùng `--end` hoặc `--reference` để tiếp tục từ trạng thái đã lưu với cùng model. Lượt đã hoàn tất cùng kỳ và chế độ sẽ trả kết quả cũ.
