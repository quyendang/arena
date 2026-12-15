# Futures Arena

Đấu trường mô phỏng cho 20 bot trên Binance USDⓈ-M Futures. Chạy bằng Node.js 22 trở lên với `npm start`, sau đó mở `http://localhost:3000`. Mã ứng dụng dùng các thư viện chuẩn của runtime.

- `PORT` đặt cổng HTTP, mặc định 3000.
- `ARENA_DATA_DIR` đặt thư mục lưu mùa giải khi chạy cục bộ. Trên Railway, gắn một volume vào `/data` và chạy một replica. Ứng dụng tự nhận `RAILWAY_VOLUME_MOUNT_PATH`.
- `BINANCE_FUTURES_URL` mặc định là `https://fapi.binance.com`. Nguồn phải phục vụ các endpoint Binance USDⓈ-M Futures công khai. Ứng dụng không yêu cầu API key.
- `/health` cho biết tiến trình, nguồn giá và trạng thái cấu hình lưu trữ.

Vốn đầu mùa là 1.000 USDT ảo mỗi bot. Mùa kéo dài một tháng theo lịch Việt Nam. Mỗi mùa dùng top 10 hợp đồng USDT perpetual theo khối lượng 24 giờ lúc khai mạc. Mỗi bot giới hạn bốn vị thế, 400 USDT tổng ký quỹ, 100 USDT mỗi vị thế và 10× đòn bẩy. Ký quỹ mô phỏng cô lập. Phí 0,05%, trượt giá 0,02% mỗi chiều và ký quỹ duy trì 0,5%. Funding, sổ lệnh và bậc ký quỹ động không được mô phỏng.

Bot phân tích 72 giờ nến 5 phút đã đóng; 10 bot tên tiếng Việt gộp thành nến 15 phút và 1 giờ. Đấu trường dùng giá mark mới để quản lý vị thế và khớp các tín hiệu. Backtest khớp theo giá mở nến tiếp theo, tính stop trước take nếu cùng bị chạm, và kết thúc bằng giá đóng cửa của nến cuối. Backtest chọn danh sách cặp từ mùa hiện tại. Dữ liệu khi nguồn kết nối gián đoạn được đánh dấu trên dashboard, và bot tạm ngừng xử lý các cặp thiếu giá mark mới.

## Bot Jev

Bảng "Bot Jev" có một bản sao (`jev_<id>`) cho mỗi bot gốc. Bản sao dùng cùng tín hiệu vào lệnh, ký quỹ, đòn bẩy, SL và TP với bot gốc, có tài khoản, vị thế và nhật ký riêng. Jev (TypeSafe System One, câu hỏi Choice `HOLD` / `EXIT_EARLY`) chỉ được quyết định thoát sớm; SL, TP và thanh lý luôn được kiểm tra trước. Logic nằm trong `jev.mjs`, kiểm thử trong `test/` (`npm test`).

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `JEV_API_KEY` | (trống) | Khóa API TypeSafe. Trống thì không gọi Jev, bản sao chạy giống bot gốc |
| `JEV_EXIT_THRESHOLD` | `0.75` | Xác suất `EXIT_EARLY` tối thiểu để đóng sớm |
| `JEV_DAILY_BUDGET` | `60` | Số lượt đánh giá vị thế mỗi ngày (giờ Việt Nam) cho toàn bộ bản sao |
| `JEV_COOLDOWN_MIN` | `15` | Khoảng tối thiểu giữa hai lần đánh giá một vị thế |
| `JEV_MIN_HOLD_MIN` | `10` | Vị thế phải mở ít nhất chừng này phút mới được xét |
| `JEV_PROGRESS` | `0.5` | Ngưỡng quãng đường từ giá vào tới SL hoặc TP để gọi Jev |
| `JEV_TIMEOUT_MS` | `8000` | Thời gian chờ API |
| `JEV_MAX_AGE_MS` | `90000` | Phản hồi đến muộn hơn thì bỏ |
| `JEV_MODEL` | `jev-latest` | Model TypeSafe |
| `JEV_API_URL` | `https://api.typesafe.ai/v1/systemone` | Endpoint |

Mỗi phản hồi được ghi vào `jev-responses.jsonl` trong thư mục dữ liệu. Backtest replay các phản hồi này; giai đoạn không có phản hồi được ghi rõ là chưa đánh giá được tác động của Jev.

## Cu Tý 1993 — autonomous paper trader

Bot thứ 41 chỉ có mặt trong live Arena, không tham gia backtest 40 bot. Tài khoản mới 1.000 USDT ghép theo ID, không reset mùa hoặc tài khoản cũ. Các bot gốc không đổi tín hiệu. Cu Tý tự phân tích OHLCV đóng (5m/15m/1h/4h từ lịch sử 72h; chỉ báo thiếu dữ liệu là null), chọn coin, Long/Short, thời điểm, sizing, SL/TP, giữ lệnh, đóng từng phần, tăng vị thế và điều chỉnh bảo vệ. OpenAI proxy dùng Chat Completions JSON schema; INSPECT cho phép đọc thêm nến của một coin với tối đa một lần gọi bổ sung. Jev phản biện OPEN/ADD/MODIFY; từ chối hoặc API lỗi không được tăng rủi ro. Đóng/giảm vị thế không phụ thuộc Jev. Không đặt lệnh thật.

Railway Variables (không commit khóa):
- OPENAI_API_KEY: bắt buộc; JEV_API_KEY dùng lại biến sẵn có.
- OPENAI_BASE_URL=https://ai.thaybinh.vn/v1
- OPENAI_MODEL=gpt-6.2-sol
- OPENAI_PROTOCOL=chat (hoặc responses nếu proxy chỉ hỗ trợ Responses API).
- OPENAI_JSON_MODE=object nếu Chat Completions proxy chỉ hỗ trợ JSON object thay vì schema; local validator vẫn bắt buộc. OPENAI_TOKEN_FIELD=max_tokens nếu proxy không hỗ trợ max_completion_tokens.
- CUTY_ENABLED=0: tắt phân tích AI; protection vẫn chạy.
- CUTY_DAILY_BUDGET=72: giới hạn lượt gọi OpenAI/ngày theo giờ VN, bao gồm INSPECT; Jev có bộ đếm riêng không trừ ngân sách 20 bot Jev.
- CUTY_MAX_OUTPUT_TOKENS=2500, CUTY_FLAT_MINUTES=30, CUTY_ACTIVE_MINUTES=10.
- Risk cap mặc định 25 USDT/lệnh, 80 USDT/tổng vị thế dựa trên SL và chi phí mô phỏng; gap có thể vượt cap. Giữ giới hạn 100 margin/vị thế, 400 tổng, 4 vị thế, 10x. Không xóa SL.

Decision journal, bài học và lịch đánh thức lưu cùng arena-v2.json trên volume; cuty-decisions.jsonl lưu snapshot và quyết định. Đánh giá bất đồng bộ, bỏ phản hồi quá 90 giây, nến/position thay đổi, giá lệch >0,3% hoặc hết mùa. Watch price kích hoạt đánh giá chứ không phải limit order. Partial exit tính là một lần đóng trong thống kê. Chưa hỗ trợ order book/OI/funding, limit order, replay AI hay trailing tự động. Không diễn giải kết quả live như chứng minh lợi nhuận. API cost ngoài vốn paper; đặt spending limit tại proxy. Khi thiếu key bot hiển thị disabled và không gọi API. Proxy phải hỗ trợ JSON output theo schema hoặc chế độ object; nếu không, request thất bại an toàn. Không gửi khóa trong mã nguồn hay context AI.
