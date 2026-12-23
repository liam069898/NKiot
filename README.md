# NKiot

Ứng dụng bán hàng dùng giao diện JavaScript thuần, máy chủ Node.js và SQLite. Máy chủ kiểm tra đăng nhập, quyền, chi nhánh và thực hiện giao dịch; trình duyệt nhập liệu và hiển thị kết quả.

## Khởi chạy

Yêu cầu **Node.js 24 trở lên**. Máy chủ dùng module `node:sqlite` tích hợp, không cần cài thư viện để chạy:

```bash
npm start
```

Mở `http://localhost:3000`. Thiết bị cùng LAN dùng `http://<IP-máy-chủ>:3000`. Không mở trực tiếp `index.html` bằng `file://`.

- POS và lệnh backup dùng chung thứ tự chọn database: `NKIOT_DB_PATH`, `MINIKIOT_DB_PATH`, rồi `nkiot.db` nếu đã tồn tại, nếu không là `minikiot.db` trong thư mục dự án. Khi vận hành nên luôn đặt đường dẫn tuyệt đối qua biến môi trường.
- `HOST` mặc định `0.0.0.0`, `PORT` mặc định `3000`. `TZ` mặc định `Asia/Ho_Chi_Minh` (giờ chứng từ và báo cáo theo ngày tính theo giờ máy chủ).
- Database mới có danh mục/chi nhánh mặc định, bảng nghiệp vụ trống và tài khoản `admin`. Mật khẩu ngẫu nhiên được in một lần ở terminal. Có thể đặt `MINIKIOT_ADMIN_PASSWORD` trước lần khởi tạo đầu tiên, từ 8 đến 1024 ký tự.
- Với database có sẵn, tài khoản và mật khẩu đăng nhập được giữ nguyên; mật khẩu được chuyển sang dạng băm. Nên đổi các mật khẩu ngắn/mặc định còn lại.
- Phiên đăng nhập nằm trong bộ nhớ máy chủ; khởi động lại máy chủ yêu cầu đăng nhập lại. Giao dịch chờ và khóa chống ghi trùng vẫn được lưu bền vững.

Tailwind CSS và font Inter được phục vụ từ máy chủ. Hình VietQR vẫn lấy từ dịch vụ ngoài nên cần Internet để hiển thị. Thanh toán chuyển khoản/thẻ là ghi nhận do thu ngân nhập; chưa có xác nhận tự động từ ngân hàng.

## Portal tạo tenant local

Portal local tạo DB, cấu hình riêng và tự chạy POS cho từng nhà bán hàng. Chỉ cần chạy portal trên loopback:

```bash
NKIOT_SUPER_ADMIN_PASSWORD='mat-khau-it-nhat-8-ky-tu' npm run admin:local
```

Mở `http://localhost:4100`, tạo nhà bán hàng và nhấn URL POS được hiển thị. Portal tự tạo database riêng, chạy POS và khởi động Hub local khi cần; không cần chạy lệnh riêng cho từng tenant. Giữ portal chạy để POS hoạt động; khi khởi động lại portal, POS đã tạo sẽ tự chạy lại. Nếu cổng POS đã được chương trình khác dùng, chọn cổng khác. Ví dụ tenant `a` dùng `http://a.localhost:3101`; `a.localhost` giúp browser tách cookie phiên khỏi tenant khác. Dữ liệu local nằm trong `data/local-admin/`, đã được `.gitignore`; `tenant.env` chứa API key Hub và không được gửi lên browser hoặc commit.

### Sao lưu tự động

Portal tự sao lưu mỗi ngày cho từng nhà bán hàng và cho Hub, mặc định lúc **2:00** (đổi bằng `NKIOT_BACKUP_HOUR=0..23`). Nếu portal được bật sau giờ hẹn mà hôm đó chưa có bản sao, nó chạy bù ngay khi khởi động.

- Nơi lưu: `data/local-admin/backups/<tenant>/` và `data/local-admin/backups/hub/`, quyền `600`.
- Giữ **7 bản ngày** (`daily-YYYYMMDD.db`) và **4 bản tuần** (`weekly-YYYY-Www.db`); bản cũ hơn bị xóa tự động.
- Mỗi bản ghi bằng `VACUUM INTO` ra file tạm, phải vượt `PRAGMA integrity_check` rồi mới `rename` đè lên tên chính thức. Bản mới lỗi không bao giờ thay thế bản tốt gần nhất.
- Xem trạng thái và bấm **Sao lưu ngay** ở khối “Sao lưu tự động” trên trang quản trị; API: `GET /api/backups`, `POST /api/backups/run` (cần CSRF).
- Sao lưu tự động chỉ áp dụng cho portal local. Khi chạy POS riêng lẻ (`npm start`) vẫn dùng `npm run backup` như mục dưới.

## Nâng cấp từ bản cũ

Dừng tiến trình máy chủ cũ trước khi chạy bản mới. Lần nâng cấp schema đầu tiên tự tạo bản sao nhất quán `minikiot.db.before-v2-<timestamp>.bak` bằng SQLite trước khi sửa schema. Nếu sao lưu hoặc nâng cấp thất bại, máy chủ không tiếp tục khởi động. Không chạy đồng thời phiên bản máy chủ cũ và mới trên cùng database.

Dữ liệu nghiệp vụ không được tự thay bằng dữ liệu mẫu khi danh mục sản phẩm trống. Cache LocalStorage cũ được giữ riêng để quản trị viên tải về đối soát, không tự ghi đè database. Bản sao trước nâng cấp có thể chứa mật khẩu dạng cũ; lưu trong thư mục chỉ người quản trị máy chủ có quyền truy cập.

Hóa đơn cũ thiếu giá vốn lịch sử sẽ hiển thị **“Thiếu giá vốn lịch sử”**. Chứng từ thiếu serial hoặc có phiếu trả cũ chưa xác định đủ tiền/nợ phải được đối soát trước khi tiếp tục hoàn/hủy. Không suy đoán rồi tự sửa số liệu lịch sử.

## Lưu giao dịch và mất kết nối

- Bán, nhập, trả, hủy, chuyển kho, nhận hàng, kiểm kho, thu/chi và thanh toán công nợ được xử lý trên máy chủ trong transaction.
- Mỗi yêu cầu có mã chống xử lý lặp và revision. Dữ liệu cũ từ máy khác bị từ chối; tải lại và kiểm tra trước khi gửi lại.
- Mất phản hồi sau khi gửi: trình duyệt giữ yêu cầu chờ, đối soát lại cùng mã để tránh ghi trùng. Không xóa dữ liệu trình duyệt khi còn yêu cầu chưa rõ kết quả.
- Hệ thống **không hỗ trợ tạo giao dịch bán mới hoàn toàn offline**. Cần kết nối máy chủ để xác nhận thành công; không nhầm Internet với kết nối LAN tới máy chủ.
- Nút tải dữ liệu/đối soát và bản tải phục hồi giúp kiểm tra yêu cầu chờ hoặc bị từ chối. Giao dịch sửa nhân viên có mật khẩu không lưu mật khẩu vào hàng đợi LocalStorage; khi tải lại trang, ứng dụng hỏi máy chủ xem yêu cầu đã được ghi hay chưa.
- Giỏ hàng chưa gửi nằm trong bộ nhớ trang và không phải bản nháp được lưu bền vững. Giao dịch đã gửi nhưng chưa rõ kết quả được lưu riêng để phục hồi.

## Sao lưu và phục hồi

Tạo bản sao nhất quán, kể cả dữ liệu đã commit còn nằm trong WAL, bằng:

```bash
npm run backup -- /duong-dan/ban-sao-2026-10-20.db
```

Thư mục đích phải tồn tại và tên file phải mới. Lệnh không ghi đè file cũ. Có thể chạy khi máy chủ đang hoạt động. Giữ nhiều bản sao ở nơi khác với máy vận hành; không chỉ sao chép riêng file `.db` trong lúc đang chạy WAL.

Tạo bản sao theo vòng quay, chỉ xóa bản cũ sau khi `integrity_check` và các bảng cốt lõi được đọc thành công:

```bash
npm run backup -- --rotate /duong-dan/thu-muc-sao-luu 14
npm run backup -- --verify /duong-dan/thu-muc-sao-luu/minikiot-....db
```

Tham số cuối là số bản giữ lại, mặc định `7`. Đặt cron/systemd timer chạy lệnh rotation mỗi ngày. Sao chép thư mục snapshot đã kiểm tra sang máy/vùng lưu trữ khác; kiểm thử phục hồi định kỳ trên đường dẫn database tạm.

Phục hồi:

1. Dừng toàn bộ tiến trình đang sử dụng database.
2. Giữ nguyên bộ file hiện tại (`.db`, `-wal`, `-shm`) trong một thư mục lưu riêng để có thể quay lại.
3. Chép bản sao cần phục hồi thành một file `.db` mới, ở đường dẫn không có WAL/SHM cũ cùng tên.
4. Chạy `npm run backup -- --verify /duong-dan/file-phuc-hoi.db`, đặt `MINIKIOT_DB_PATH` trỏ tới file phục hồi và chạy máy chủ. Kiểm tra số lượng chứng từ, tồn kho và công nợ trước khi tiếp tục bán.

Nút xuất JSON trong giao diện chỉ xuất dữ liệu tài khoản được phép xem và không có mật khẩu. Đó không phải bản sao đầy đủ để khôi phục máy chủ.

## Nhập hàng nhanh

- Phiếu nhập dùng màn hình rộng: hàng nhập bên trái, thanh toán bên phải; điện thoại dùng một cột, nút hoàn thành cố định phía dưới.
- Kho nhận được chọn rõ trên phiếu; khi đang xem toàn bộ chi nhánh phải chọn kho. Nhà cung cấp không tự chọn mặc định, có tìm theo tên/mã/số điện thoại.
- Hàng thường sửa số lượng trực tiếp. Hàng IMEI tự đếm số lượng từ serial đã quét/dán; chọn lại SKU không tăng số lượng ảo. Bảng kiểm định thu gọn, ảnh và tình trạng là tùy chọn; serial mới hiển thị chưa kiểm định thay vì tự gán như mới.
- Thanh toán tách thành chưa trả, trả đủ và trả một phần. Số tiền trả một phần được giữ khi sửa hàng, giá, IMEI hoặc ảnh. Giá gợi ý là giá vốn hiện tại, không phải giá nhập gần nhất.
- Đóng phiếu đang soạn cần xác nhận. Nội dung được giữ trong cùng phiên trang/người dùng khi mở lại, **chưa lưu nháp qua reload**. Trình duyệt có cảnh báo rời trang; không thay thế backup hay lưu nháp bền vững.
- Khi chưa rõ kết quả gửi, phiếu khóa chỉnh sửa và có nút kiểm tra kết quả để đối soát cùng request ID; không lập lại phiếu mới. Sau khi lưu thành công mở chi tiết phiếu để kiểm tra/in.
- Chưa hỗ trợ giá riêng từng IMEI, nhập Excel hoặc lưu nháp đồng bộ nhiều thiết bị.

## Trả hàng nhập

- Mở chi tiết phiếu nhập chưa hủy → **Trả hàng NCC**. Mỗi lần trả tạo chứng từ riêng `PTN……` trong bảng `import_returns`; phiếu nhập gốc không bị sửa nên đối chiếu được lịch sử và trả được nhiều đợt.
- Số lượng trả bị chặn theo phần còn lại (đã nhập trừ các lần trả trước). Hàng quản lý IMEI phải chọn đúng serial chưa trả **và còn trong kho**; máy đã bán hoặc chuyển chi nhánh sẽ bị từ chối.
- Khi lưu: trừ tồn kho, gỡ IMEI (kèm chi tiết máy), giảm `totalBought` của nhà cung cấp. Phần còn nợ được cấn trừ trước; chỉ phần dư mới sinh phiếu thu "Trả hàng nhập" trong sổ quỹ.
- Giá vốn bình quân **không đổi** khi trả, vì hàng ra khỏi kho theo đúng giá vốn hiện tại; tiền nhà cung cấp hoàn tính theo giá nhập của dòng phiếu nhập.
- Quyền: cần quyền `imports`. Phiếu nhập đã hủy hoặc thiếu giá nhập lịch sử sẽ bị từ chối kèm yêu cầu đối soát.
- Danh sách Nhập hàng hiện badge `↩ Đã trả N` trên phiếu đã trả; mở chi tiết phiếu để xem lịch sử từng chứng từ trả (mã, thời gian, hàng, số lượng, giá trị, lý do) và tổng đã trả nhà cung cấp.

## Đổi hàng

- **Đổi hàng với khách:** từ chi tiết hóa đơn bán chọn **Đổi hàng** → chọn sản phẩm khách trả lại và sản phẩm đổi lấy, hệ thống đối soát giá trị hai bên và chỉ thu thêm/hoàn lại phần chênh lệch.
- **Đổi hàng với nhà cung cấp:** từ chi tiết phiếu nhập chọn **Đổi hàng NCC** → chọn máy/sản phẩm trả lại (máy lỗi) và hàng NCC đổi lại; công nợ được cấn trừ và chỉ ghi thu/chi phần chênh lệch.
- Mỗi lần đổi tạo chứng từ `DH……` liên kết ba chứng từ: chứng từ gốc, phiếu trả và chứng từ thay thế. Toàn bộ chạy trong một giao dịch nên không thể lệch tồn kho hay công nợ; gửi lại cùng request ID không tạo lần đổi thứ hai.
- Hàng trả về vẫn nhập lại kho như luồng trả hàng hiện tại; người dùng tự ghi chú "lỗi" nếu cần. Đổi hàng không sinh doanh thu/quỹ ảo: phần cấn trừ không được ghi thêm vào doanh thu hoặc chi phí.
- Ngang giá không phát sinh thu/chi; hàng mới đắt hơn thì khách/NCC trả thêm, rẻ hơn thì hoàn lại.

## Giá bán theo từng IMEI và giá bán khi nhập hàng

- Hàng quản lý Serial/IMEI có thể đặt **giá bán riêng cho từng máy** trong `product.imeiDetails[serial].salePrice`. Máy chưa có giá riêng dùng giá bán chung của mã hàng (`product.price`), nên dữ liệu cũ không bị đổi giá.
- **Khi nhập hàng:** mỗi dòng có thêm ô _Giá bán_. Với hàng IMEI, giá dòng là **giá mặc định cho máy mới**; máy đã được chỉnh giá riêng sẽ giữ nguyên khi đổi giá dòng. Giá 0/trống không được lưu thành giá bán. Hàng không IMEI cập nhật giá bán chung của mã hàng. Chỉ cần quyền `posPrice` khi giá bán thực sự thay đổi; nhập hàng với giá mặc định không đòi quyền này. Giá nhập (giá vốn) vẫn tách riêng, tổng tiền hàng và công nợ NCC chỉ tính theo giá nhập.
- **Tại POS:** bấm chọn IMEI để xem và sửa giá bán từng máy. Tổng tiền dòng hàng là tổng giá các máy đã chọn; hóa đơn lưu `imeiPrices` theo serial nên doanh thu, trả hàng, hủy và đổi hàng dùng đúng giá lịch sử của từng máy.
- **Giá kho đổi khi POS đang mở:** khi thanh toán, POS so giá từng IMEI đang chọn với giá đã lưu lúc thêm vào giỏ. Nếu giá kho đã đổi, hệ thống dừng lại, hiển thị danh sách giá cũ → giá mới và yêu cầu xác nhận cập nhật (giữ nguyên giá thu ngân đã tự nhập) trước khi kiểm tra lại tiền khách đưa. Server cũng từ chối hóa đơn gửi kèm giá IMEI cũ (409) để tránh bán sai giá.
- **Hàng hóa → Chi tiết → Thiết lập giá** (hoặc bấm `IMEI (n)`) mở bảng **Thiết lập giá & thông tin sản phẩm**. Chọn một chi nhánh, tìm serial, lọc theo nguồn giá, ảnh, mô tả hoặc trạng thái chỉnh sửa. Danh mục hiển thị khoảng giá các máy còn tồn.
- Khi xem tất cả chi nhánh, chọn kho trong bảng để sửa mà không đổi chi nhánh của POS. Sửa giá ngay trên dòng hoặc trong bảng chi tiết máy. Giá phải là số nguyên dương. **Xóa giá riêng** đưa máy về giá chung của mã hàng.
- **Áp giá hàng loạt** theo máy đã chọn, kết quả lọc hoặc toàn bộ tồn kho. Xem trước số máy thay đổi, được giữ nguyên và dưới giá vốn. Mặc định giữ giá riêng và giá vừa sửa, chỉ thay thế nếu tích **Ghi đè**. **Áp dụng vào bản nháp** chưa ghi xuống kho.
- Bấm dòng máy hoặc nhấn Enter trên Serial để chỉnh giá, **Mô tả sản phẩm**, ảnh và video. Bấm lại dòng đó để đóng hoặc bấm dòng khác để chuyển máy. Trên màn hình nhỏ dùng mũi tên quay lại. Máy chưa có mô tả riêng sẽ hiện chi tiết kiểm định cũ nếu có. Ghi chú nội bộ cũ không được dùng làm mô tả. Catalog đã phát hành giữ bản chụp ban đầu.
- **Quay lại** giữ nội dung đang sửa, **Khôi phục máy này** bỏ thay đổi của một serial. **Bỏ bản nháp** bỏ toàn bộ thay đổi sau khi xác nhận. **Lưu thay đổi (n)** (Ctrl/⌘ + S) ghi tất cả máy trong bản nháp, kể cả máy ngoài bộ lọc. Nếu tệp tải lỗi, chọn **Xem lỗi** rồi **Thử lại** hoặc **Bỏ qua** trước khi lưu. Nếu chưa rõ kết quả lưu, chọn **Kiểm tra kết quả**. Quyền `products` cho phép sửa thông tin; sửa giá cần thêm `posPrice`.
- **Lịch sử giá bán** ở cuối chi tiết máy hiển thị tối đa 50 thay đổi gần nhất của serial đang tồn theo sản phẩm và chi nhánh, gồm người sửa, thời gian, giá cũ, giá mới và nguồn giá. Từ phiên bản cơ sở dữ liệu 19, hệ thống ghi thay đổi giá qua danh mục, không ghi giá sửa tạm tại POS hoặc bản nháp, không suy đoán lịch sử cũ.
- **Cập nhật giá cho hàng đã nhập kho:** mở Hàng hóa → Sửa (cần quyền `posPrice`). Hàng không IMEI sửa trực tiếp ô *Giá bán* (phải lớn hơn 0). Hàng IMEI: sửa *Giá bán* rồi tích **“Áp dụng giá bán mới cho tất cả IMEI đang tồn kho”** để ghi giá mới cho mọi máy thuộc chi nhánh; không tích thì chỉ đổi giá chung (dùng cho máy chưa có giá riêng). Giá vốn, tồn kho và IMEI không bị thay đổi; hóa đơn cũ giữ nguyên giá lịch sử.
- Hủy phiếu nhập hoàn nguyên giá bán đã đặt (máy nhập mới bị gỡ khỏi danh mục). Xóa/ngừng kinh doanh vẫn đi qua nghiệp vụ danh mục hiện có.
- Báo cáo tồn kho tính giá trị bán theo giá từng IMEI; Open API trả `price` cho từng unit; catalog gửi khách mặc định lấy giá theo IMEI đã chọn.
- **Giới hạn:** hàng không quản lý Serial vẫn chỉ có một giá bán chung cho mỗi mã (muốn nhiều giá cho hàng không IMEI cần thêm quản lý theo lô/mã đơn vị ở giai đoạn sau).

## Báo cáo Lãi lỗ

- Trang Báo cáo có thêm tab **Lãi lỗ**: doanh thu thuần − giá vốn hàng bán − chi phí hoạt động = **lợi nhuận trước thuế (tạm tính)**. Số này chưa trừ thuế TNDN, khấu hao và chi phí phân bổ nên được ghi rõ là tạm tính.
- Chi phí hoạt động lấy từ Sổ quỹ theo nhóm: mặt bằng, lương, vận chuyển, điện nước & mạng, chi khác. **Nhập hàng và trả nợ nhà cung cấp không tính là chi phí của kỳ** để tránh tính trùng với giá vốn khi bán. Các khoản chi chưa phân loại được gom riêng kèm cảnh báo.
- Doanh thu, giá vốn và lợi nhuận gộp được tính chung một hàm với tab Bán hàng (`computeSalesFigures`) nên hai báo cáo không lệch nhau. Thiếu giá vốn lịch sử thì hiển thị "Chưa xác định" thay vì bịa số lãi.
- Có biểu đồ doanh thu/lợi nhuận ròng theo ngày, cơ cấu chi phí theo nhóm, bảng kết quả kinh doanh chi tiết và xuất CSV/in như các báo cáo khác.

## Link catalog gửi khách

- Link catalog gửi khách dùng domain đang mở app (`window.location.origin`). Cửa hàng chạy nhiều domain có thể đặt domain riêng tại **Cài đặt → Domain link catalog gửi khách** (`settings.catalogBaseUrl`), ví dụ `https://kalo.nshop.site`.
- Cấu hình chỉ áp dụng cho link catalog; API, hóa đơn và các link khác không đổi. Để trống thì giữ nguyên hành vi cũ.
- Giá trị phải là origin hợp lệ dạng `https://ten-mien` (không kèm path, query hay dấu `/` cuối); giá trị không hợp lệ bị bỏ qua để link không bao giờ trỏ sai.
- Domain đã đặt phải trỏ về đúng máy chủ đang chạy tenant đó, nếu không khách mở link sẽ lỗi dù link hiển thị đúng.

## Sửa lỗi toàn vẹn dữ liệu sau review

- Trả hàng có IMEI phải gửi/chọn đúng serial nhận lại; backend từ chối serial đã trả, ngoài hóa đơn hoặc không khớp số lượng. Hủy hóa đơn chỉ hoàn các serial chưa trả.
- Hoàn kho tính giá vốn bình quân từ giá vốn lịch sử trên hóa đơn. Chứng từ thiếu giá vốn hoặc lịch sử serial phải đối soát trước; không tự sửa chứng từ cũ.
- Quản lý nhân viên không được đổi mật khẩu/điều chuyển tài khoản vốn thuộc chi nhánh ngoài phạm vi. Chi nhánh chính phải nằm trong danh sách chi nhánh được cấp.
- Kho chung được cập nhật sau nghiệp vụ và sửa danh mục, trước khi lưu/outbox. Danh sách IMEI công khai chỉ gồm thiết bị còn tồn; metadata lịch sử nội bộ được giữ nguyên.
- Báo cáo tồn toàn bộ chi nhánh cộng giá trị từng kho; giá đơn vị tổng hợp là bình quân gia quyền.
- Test backend có bootstrap môi trường riêng trước khi nạp ứng dụng, không kế thừa đường dẫn DB/uploads và credentials Hub vận hành.

Nâng cấp backend và tải lại trình duyệt cùng lúc. Yêu cầu trả hàng cũ đang pending không có IMEI sẽ bị từ chối nếu chưa thực thi; kiểm tra kết quả/chứng từ trước khi lập yêu cầu mới. Dữ liệu tồn/giá vốn đã sai từ trước không được tự động sửa bằng bản cập nhật này.

## Kiểm thử và bảo trì

```bash
npm ci
npm run check
npm test
npm run format:check
npm run assets:check   # public/tailwind.css phải khớp bản build từ source
npm run verify         # chạy cả 4 bước trên theo thứ tự
```

`npm run verify` được CI (`.github/workflows/verify.yml`) chạy trên mọi push và pull request, kèm bước build lại Tailwind rồi `git diff --exit-code` để chặn phát hành giao diện thiếu style. Thêm class Tailwind mới vào `index.html`/`app.js`/`admin.*` thì phải chạy `npm run assets:build` và commit `public/tailwind.css`.

Các thư viện npm chỉ phục vụ phát triển/kiểm thử. Bộ test dùng SQLite tạm và jsdom, nối frontend tới HTTP handler thật bằng request/response giả lập; không sử dụng `minikiot.db` hiện tại. Bao gồm phân quyền, chống mất/ghi trùng giao dịch, tồn kho/IMEI, hoàn tiền/công nợ, XSS, báo cáo, migration và phục hồi bản sao. Chưa thay thế kiểm thử trên trình duyệt thật, máy in, scanner, mobile và tải lớn.

Nếu dự án nằm trên ổ mạng như SMB, việc nạp jsdom từ `node_modules` có thể quá chậm và làm test UI/integration như bị treo. Chạy kiểm thử trên bản sao ở ổ cục bộ:

```bash
verify_dir="$(mktemp -d /tmp/minikiot-verify.XXXXXX)"
git ls-files -z | rsync -a --from0 --files-from=- ./ "$verify_dir"/
cd "$verify_dir"
npm ci --ignore-scripts
npm run check
npm test
npm run format:check
```

Các module chính:

- `server.js`, `security.js`: HTTP, session, mật khẩu và quyền.
- `application.js`, `domain.js`: revision, giao dịch, validation, nghiệp vụ.
- `db.js`, `backup.js`: SQLite, migration và sao lưu.
- `constants.js`: hằng số dùng chung server/trình duyệt (chi nhánh mặc định cho bản ghi cũ, mã khách lẻ).
- `catalog-patch.js`, `client-store.js`, `ui-safety.js`: tạo thay đổi danh mục tối thiểu, kết nối, phục hồi yêu cầu, render HTML an toàn và in. Nạp `catalog-patch.js` trước `client-store.js`.
- `app-utils.js`, `app-reports.js`, `app-export.js`, `app.js`: tiện ích, báo cáo, mã vạch/xuất file và giao diện. Các script dùng chung phạm vi global, phải được nạp theo thứ tự trong `index.html`; `app.js` được nạp sau cùng.
- `data.js`: dữ liệu ví dụ cho test và mặc định khởi tạo, không phục vụ ra trình duyệt. URL `/data.js` trả về `client-store.js`.
- `open-api-service.js`: Open API chỉ đọc cho ứng dụng ngoài, xác thực Bearer token theo chi nhánh.

Plugin Deplao đã tách khỏi NKiot, nằm tại `/Users/nhattran/Desktop/deplao-nkiot` trên máy phát triển.
Mã nguồn và ZIP plugin không còn nằm trong dự án này. NKiot chạy và kiểm thử độc lập;
không cần cài Deplao. Kiểm thử HTTP cho bên tích hợp vẫn ở `/Users/nhattran/Desktop/NKiot/tests/open-api.test.js`.

Xem [trạng thái sửa lỗi](FIXES.md), [báo cáo review ban đầu](CODE_REVIEW.md),
[rà soát và dọn mã 2026-11-07](CLEANUP_REVIEW.md) và [triển khai HTTPS/reverse proxy](DEPLOYMENT.md).

## Phạm vi API Key hàng hóa

- **Cài đặt → Kết nối Deplao (API Key) → Tạo API Key mới**: quản trị viên chọn một hoặc nhiều chi nhánh trong cùng cửa hàng. **Chọn hết hiện có** chỉ chọn danh sách hiện tại. **Tất cả chi nhánh** bao gồm cả chi nhánh được tạo sau này. Quyền vẫn chỉ đọc sản phẩm và ảnh.
- `POST /api/tokens`: gửi `name`, `expiresInDays` và một trong hai trường `branchIds: ["id1", "id2"]` hoặc `allBranches: true`. Vẫn nhận `branch` là tên một chi nhánh cho ứng dụng cũ. Không dùng `branch: "ALL"`. Khi nâng cấp cơ sở dữ liệu lên phiên bản 20, key hợp lệ cũ được gắn với ID của chi nhánh tương ứng, không được tự mở rộng. Key không xác định được chi nhánh cần tạo lại.
- `GET /api/v1/open/branches` trả ID, mã và tên các chi nhánh được cấp. Danh sách và chi tiết `GET /api/v1/open/products[/<code>]` có thể lọc bằng `?branch=CN01` (mã) hoặc `?branchId=...` (ID). Các đường dẫn này và `/api/v1/open/media/:id` yêu cầu `Authorization: Bearer …`.
- Danh sách và chi tiết dùng cùng quy tắc cho cả key một và nhiều chi nhánh: `price` và `salePrice` là giá bán thấp nhất của hàng đang có, `minPrice`–`maxPrice` là khoảng giá, `basePrice` là giá chung trước khi áp giá riêng. Máy hoặc kho chưa đặt giá (`0`) không kéo giá hiển thị cấp sản phẩm về `0` khi vẫn còn máy đã đặt giá `> 0`. Hàng không quản lý IMEI hoặc đã hết máy dùng giá chung. Lưu ý khi nâng cấp: key một chi nhánh trước đây trả giá chung ở `price`. Trên danh sách, `min_price` và `max_price` lọc theo giá bán thực tế của từng máy trước khi tính khoảng giá và phân trang.
- `description` là mô tả chung trong **Hàng hóa → Chỉnh sửa**. Nếu trống, chỉ dùng mô tả của máy khi có một máy hoặc tất cả máy trả về cùng mô tả. Khi báo giá từng máy, đọc `units[].price` (hoặc `units[].salePrice`) và `units[].description` trên cùng một dòng. Máy chưa có mô tả riêng dùng chi tiết kiểm định cũ nếu có, sau đó mới dùng mô tả chung. Khi máy đã cập nhật hoặc xóa `description`, trường `conditionDetail` trả về qua Open API cũng đồng bộ theo giá trị mới để tránh lộ mô tả kiểm định cũ. Mô tả riêng đã xóa được giữ trống. Không dùng ghi chú nội bộ.
- Với key nhiều chi nhánh hoặc tất cả, API gộp theo mã hàng trước khi phân trang. `branches[]` có giá chung, giá bán, khoảng giá, mô tả, ảnh và trạng thái từng kho; `units[]` có thêm `branchId`, `branchCode`, `branch`. `basePrice` ở cấp mã hàng thuộc kho có giá bán thấp nhất trong phạm vi đã lọc. Nếu mô tả khác nhau giữa các kho đang chào bán, xem `branches[].description` hoặc `units[].description` thay vì dùng chung một mô tả.

### Đồng bộ giá và mô tả theo máy

Khi người dùng chọn một máy, lưu `units[].id` cùng mã hàng. Không ghép theo thứ tự mảng, giá thấp nhất hoặc `serialMasked` vì hai máy có thể trùng bốn ký tự cuối. Khi tải lại, đọc cả `units[]` dù `price` và `description` chung không đổi, hoặc gọi `GET /api/v1/open/products/<code>?unitId=<id>` với cùng API Key. Cũng có thể dùng `GET /api/v1/open/products?unitId=<id>`. Không truyền IMEI thật thay cho ID.

Với `unitId`, kết quả chỉ có máy còn tồn khớp ID và phạm vi chi nhánh. `price`, `salePrice`, `description`, tình trạng và ảnh ở cấp sản phẩm lúc này phản ánh máy được chọn; `basePrice` và `productDescription` giữ giá và mô tả chung. ID không đổi khi sửa giá hay mô tả, nhưng phụ thuộc API Key và bản ghi hàng hóa theo kho. Khi không còn khớp, chi tiết trả 404, danh sách trả rỗng; không thay thế bằng máy khác. Nếu đổi API Key hoặc chuyển kho, tải lại danh sách và chọn lại máy.

## Ngân hàng & Dòng tiền SePay

- Menu **Ngân hàng** hiển thị tổng quan tiền vào/ra, dòng tiền ròng, giao dịch gần đây, số dư tài khoản, giao dịch chưa đối soát và cấu hình SePay.
- Quản trị viên vào **Ngân hàng → Tài khoản → Kết nối SePay**, nhập API Token rồi **Lưu cấu hình**. NKiot kiểm tra Token qua API danh sách tài khoản trước khi lưu. Token không hợp lệ không thay thế cấu hình cũ. Sau khi lưu, danh sách tự mở; dùng **Chọn từ SePay** để mở lại. Tích chọn tài khoản, chọn chi nhánh rồi **Liên kết**. Dùng **Đồng bộ ngay** để lấy lịch sử. Không cần nhập ID, số tài khoản hay tên ngân hàng khi kết nối qua Token.
- Nếu đã lưu API Token, bấm **Chọn từ SePay** ngay trong khung **Tài khoản ngân hàng**. Không cần nhập lại Token hay API Key. Bấm **Đổi cấu hình** khi muốn thay khóa hoặc xem hướng dẫn webhook. Tài khoản mới chỉ được liên kết từ danh sách SePay, không nhập thủ công.
- Danh sách lấy tối đa 100 tài khoản gần nhất. Không chọn được tài khoản tạm khóa, đã liên kết hoặc có thông tin xung đột. Tài khoản cũ khớp số và ngân hàng nhưng thiếu hoặc sai ID có thể chọn **Cập nhật mã** rồi **Cập nhật liên kết**, giữ nguyên chi nhánh, sao kê và các phiếu đã đối soát.
- Mỗi số tài khoản chỉ đăng ký một lần trong cửa hàng. Chi nhánh được chọn áp dụng cho tất cả tài khoản mới trong cùng lần liên kết. Người có quyền Sổ quỹ phải được phép xem **tất cả** chi nhánh của một tài khoản mới được xem và đối soát tài khoản đó. Lọc chi nhánh chọn các tài khoản liên quan, không tách tiền của từng chi nhánh trên sao kê chung.
- Trong **Kết nối SePay**, nhập API Token đọc giao dịch để tải lịch sử, API Key riêng cho webhook để nhận biến động mới. Ô trống giữ khóa cũ. Trước khi lưu lần đầu trên production, nên đặt `NKIOT_BANK_ENC_KEY` riêng cho tenant và sao lưu khóa ngoài DB. Nếu không đặt, khóa mã hóa được tạo trong chính DB. Không đổi khóa mà không nhập lại cấu hình. API không trả lại hai giá trị này.
- Trên SePay chọn webhook **JSON**, **API Key**, **cả hai chiều** gửi đến `https://<tên-miền-cửa-hàng>/api/sepay/webhook` (không dùng localhost), dùng cùng API Key và bật gửi lại khi HTTP lỗi. Xác nhận HTTP 200 cho giao dịch đã ghi hoặc đã nhận trước đó. Chống trùng theo tài khoản + ID SePay, kể cả khi đồng bộ bù. Số dư là `accumulated` của giao dịch gần nhất, không suy ra từ tồn quỹ. Bấm **Tải lại** để cập nhật màn hình.
- **Đồng bộ ngay** lấy tối đa 5.000 giao dịch gần nhất mỗi tài khoản trong phạm vi đã chọn, không phụ thuộc khoảng ngày đang xem. Không phải toàn bộ lịch sử nếu tài khoản có nhiều hơn 5.000 giao dịch. Không có lịch tự động gọi API; webhook dùng cho giao dịch mới.
- **Ngân hàng → Tài khoản → Sửa số dư → Số dư hiện tại**: quản trị viên nhập số dư thực tế trên ứng dụng ngân hàng (ví dụ MB) rồi bấm **Lưu số dư**. Không cần chọn ngày. Mốc mới lấy theo giờ máy chủ quy đổi sang giờ Việt Nam, chính xác đến giây. Chỉ cộng tiền vào, trừ tiền ra có thời gian giao dịch **sau** giây lưu; sao kê cũ đồng bộ bù không được tính lần nữa. Nếu có giao dịch mới trong lúc nhập, kiểm tra lại số dư và bấm **Tính lại** trước khi lưu.
- **Số dư đầu ngày** vẫn dùng được nếu biết số dư lúc 00:00, trước giao dịch đầu tiên trong ngày. Chế độ này tính cả giao dịch đúng 00:00. Cả hai chế độ áp dụng trên toàn bộ sao kê đã đồng bộ của tài khoản, kể cả các khoản chưa đối soát hoặc đã bỏ qua. Mỗi lần lưu thay mốc trước đó. **Bỏ mốc** dùng lại số dư SePay (hoặc “—” nếu không có). Thao tác không tạo phiếu Sổ quỹ hay sửa sao kê gốc.
- **Đối soát** → chọn giao dịch → tìm phiếu chuyển khoản → kiểm tra số tiền → **Gắn vào phiếu**. Tiền vào gắn phiếu thu, tiền ra gắn phiếu chi. Có thể gắn từng phần, nhiều phiếu cho một giao dịch hoặc nhiều giao dịch cho một phiếu. **Giao dịch → Chi tiết** để gỡ liên kết. Có thể bỏ qua khoản chưa gắn kèm lý do và khôi phục sau. **Sổ quỹ → Tra sao kê** lọc theo phiếu. Các thao tác này chỉ thay đổi liên kết, không tạo phiếu, cập nhật công nợ hay tự xác nhận hóa đơn. Tổng tiền vào/ra vẫn bao gồm giao dịch bỏ qua trừ khi lọc theo trạng thái.
- SePay giới hạn webhook với một số tài khoản chỉ dùng QR tĩnh NAPAS/VA terminal theo tài liệu của SePay. Cần xác nhận loại tài khoản trước khi bật webhook production.

## Bảo mật phiên và dữ liệu vận hành

- API ghi (`POST`) sau đăng nhập yêu cầu header `X-NKiot-CSRF` (hoặc `X-MiniKiot-CSRF`), gắn với từng session. `client-store.js` tự gửi token; client/script tự viết cần lấy token từ `/api/login` hoặc `/api/data`.
- Kết quả chống ghi trùng trong `processed_requests` giữ 30 ngày. Sau đó request cũ trùng `requestId` vẫn bị chặn nhờ `audit_log`; cần đối soát chứng từ thay vì gửi lại.
- `audit_log` chưa tự xóa vì chưa có chính sách lưu trữ nghiệp vụ/pháp lý.
- Chứng từ mới giữ `time` theo giờ máy chủ để hiển thị và thêm `createdAt` ISO UTC để sắp xếp, đối soát. Dữ liệu cũ không bị suy đoán giờ UTC.
- Trạng thái hàng hóa chỉ dùng `active` / `archived`; giá trị cũ `inactive` được migrate sang `archived` khi khởi động.
- Tailwind CSS và font Inter được phục vụ từ máy chủ. Sau khi sửa class trong `index.html` hoặc các file `app*.js`, chạy `npm run assets:build` và commit `public/tailwind.css`.

## Tối ưu hiệu năng đợt 2

- Lưu danh mục dùng command `catalogPatch`: chỉ gửi các dòng thêm/sửa, ID xóa và trường thiết lập thay đổi. Không đưa lịch sử hóa đơn vào request hoặc LocalStorage pending. Dòng sửa là bản ghi đầy đủ, không phải patch từng trường; thứ tự dòng mới được server append.
- Revision, transaction, kiểm tra quyền/chi nhánh, ràng buộc nghiệp vụ và idempotency vẫn do server xử lý. Command `edit` cũ vẫn được hỗ trợ để đối soát yêu cầu đang chờ; không xóa dữ liệu trình duyệt khi nâng cấp.
- Mật khẩu trong patch nhân viên chỉ giữ trong RAM; pending/rejected trong LocalStorage không chứa mật khẩu.
- Sau giao dịch chỉ render màn hình đang mở. Chuyển trang luôn render từ store mới nhất (bao gồm hóa đơn); đăng xuất vẫn dọn các màn hình bằng render toàn bộ.
- Báo cáo dùng Map/Set thay tìm kiếm lặp; giá vốn vẫn lấy từ chứng từ lịch sử.
- Đây chưa phải cập nhật SQL trực tiếp theo command: server vẫn đọc/clone snapshot và diff các bảng khi lưu; browser vẫn giữ bản sao dữ liệu để chỉnh sửa. Phân trang và tách read-model là giai đoạn tiếp theo.

Đo lại trên dữ liệu tổng hợp, không dùng DB vận hành:

```bash
npm run bench -- 20000 5000 10
node scripts/bench-ui.js
```

Benchmark HTTP dùng handler giả lập, so sánh `edit` và `catalogPatch` trên cùng tiến trình; thời gian gồm chuẩn bị payload và xử lý phản hồi. Benchmark UI dùng jsdom so sánh render toàn bộ với refresh POS, không đo layout/paint hoặc tốc độ thiết bị thật. Không dùng kết quả này để suy ra khả năng chịu tải đồng thời.

Khi triển khai: nâng cấp/restart backend trước khi tải frontend mới vì frontend mới gửi `catalogPatch`. Giữ nguyên pending cũ để đối soát.

## Tối ưu hiệu năng đợt 3 — bán hàng

- Command `sale` dùng đường ghi SQL trực tiếp mặc định, vẫn gọi cùng hàm nghiệp vụ tính tiền, phân bổ thanh toán, tồn kho/IMEI và công nợ.
- Trong `BEGIN IMMEDIATE`, server kiểm tra phiên bản snapshot rồi chỉ clone sản phẩm trong giỏ, khách hàng được chọn và danh mục chia sẻ. Lịch sử chứng từ dùng các dòng frozen, không deep-clone toàn DB.
- Chỉ UPDATE các dòng sản phẩm/khách hàng đã clone và trạng thái chia sẻ thay đổi; INSERT hóa đơn/phiếu thu mới. Không ghi lại settings hoặc chứng từ cũ. Danh mục chia sẻ đang active vẫn được đồng bộ theo quy tắc hiện có, kể cả timestamp.
- Dùng chung bộ chuyển đổi cột với writer cũ. Nếu bảng nghiệp vụ có cột legacy khác schema hiện tại thì riêng bảng đó dùng writer diff cũ. Không thay schema hoặc tự sửa dữ liệu lịch sử.
- Audit, revision, idempotency và Hub outbox vẫn commit/rollback cùng giao dịch. Cache không được cập nhật bằng dữ liệu chưa commit; đóng DB xóa cache.
- Chưa loại bỏ quét kiểm tra JSON, quét sinh mã chứng từ, đọc lại snapshot sau commit hoặc diff response. Trả/hủy/nhập/chuyển kho và danh mục vẫn dùng đường ghi snapshot. Chưa phân trang API.

So sánh hai đường ghi trên DB tạm, chạy tuần tự để tránh cạnh tranh CPU:

```bash
NKIOT_SALE_WRITE_MODE=snapshot npm run bench -- 20000 5000 10
npm run bench -- 20000 5000 10
```

Có thể đặt `NKIOT_SALE_WRITE_MODE=snapshot` và restart server để quay lại writer cũ khi cần đối soát; không cần rollback database. Không đặt biến này từ request của client.

## Bán giao hàng Viettel Post

POS hỗ trợ chế độ **Giao hàng** qua Viettel Post. Token chỉ nằm ở backend; trình duyệt
không nhận token. Đơn giao hàng được lưu trước khi tạo vận đơn, công nợ khách không
ghi cho phần thu hộ (COD), và tiền COD chỉ đối soát khi hãng xác nhận.

- Không thay đổi COD qua **Sửa vận đơn**. Khi đối soát, số tiền phải khớp hóa đơn, phí giao còn thiếu và bản ghi COD. Nếu hãng báo chênh lệch, chỉ quản trị viên được chốt sau khi kiểm tra đã nhận đủ tiền và nhập lý do. Giữ lại số hãng báo, số thực nhận và người xử lý.
- Mã 505 là yêu cầu chuyển hoàn: mở chi tiết đơn để duyệt hoàn hoặc yêu cầu phát tiếp. Sau khi duyệt hoàn, chờ mã 504 rồi nhận hàng và kiểm kho. Không tự nhập kho khi nhận webhook 505/504.
- Nếu chưa rõ hãng đã tạo vận đơn hay chưa, không hủy nội bộ. Sau 5 lần lỗi mạng liên tiếp hệ thống ngừng tự gửi lại. Kiểm tra mã tham chiếu trên Viettel Post trước khi bấm **Tạo lại vận đơn**. Nếu đã có mã, không gửi lại; chờ webhook hoặc liên hệ hãng để đối chiếu.

Cấu hình bằng biến môi trường:

```bash
NKIOT_VTP_BASE_URL='https://partnerdev.viettelpost.vn'   # hoặc https://partner.viettelpost.vn
NKIOT_VTP_USERNAME='<tài-khoản>'
NKIOT_VTP_PASSWORD='<mật-khẩu>'
NKIOT_VTP_WEBHOOK_SECRET='<secret-webhook>'
```

- **Hoặc cấu hình qua giao diện:** Cài đặt → **Kết nối Viettel Post** (chỉ Quản trị
  viên). Mật khẩu và secret webhook được mã hóa AES-256-GCM và lưu trong `app_meta`;
  không hiển thị lại cho trình duyệt.
- Webhook nhận tại `POST /api/vtp/webhook`. Xác thực bằng secret đã lưu: so khớp với trường
  `TOKEN` trong body (đúng chuẩn Viettel Post), vẫn chấp nhận header `Authorization: Bearer <secret>`
  để tương thích. Mọi phản hồi đều trả HTTP 200 kèm `reason` để hãng không gửi lại.
- Không đưa token vào `NKIOT_VTP_BASE_URL` hoặc gửi về trình duyệt. Đặc tả chi tiết:
  `VIETTELPOST_INTEGRATION_SPEC.md`.

## Đợt 4 — danh sách hóa đơn phân trang

- `GET /api/invoices` yêu cầu session và quyền `invoices`. Tham số: `branch`, `status` (`all/completed/returned/cancelled`), `q` (tối đa 200 ký tự), `date` (các preset trên giao diện), `page` và `pageSize` (mặc định 50, tối đa 100). Tổng số và dòng kết quả đều giới hạn theo chi nhánh được phép.
- API trả summary, không có items, giá vốn hoặc thông tin tài khoản. COUNT và SELECT chạy trong cùng read transaction; thứ tự theo rowid như danh sách cũ, hóa đơn mới được prepend.
- Chuyển trang gửi revision của trang trước. Nếu dữ liệu đổi, API trả 409; UI thông báo và tải lại trang đầu. Đổi bộ lọc luôn về trang đầu. Tìm kiếm debounce 250 ms; response cũ không ghi đè kết quả mới.
- Lọc thời gian dùng chung hàm với frontend và giờ local của server. Trường thời gian cũ không parse được giữ nguyên hành vi của bộ lọc hiện tại (không tự sửa dữ liệu); ngày sai cấu trúc vẫn cần đối soát. Không dùng thời gian của browser để thay đổi chứng từ.
- Schema migration 6 chỉ thêm index chi nhánh hóa đơn và mã hóa đơn của phiếu trả. Sao lưu trước khi nâng cấp và restart backend trước khi tải frontend mới. Test EXPLAIN xác nhận index chi nhánh được sử dụng; tìm substring và lọc ngày vẫn có thể quét các dòng trong phạm vi.
- Khi mở chi tiết từ trang có revision khác store, client tải/đối soát store trước rồi mới mở chứng từ đầy đủ. Luồng bán/trả/hủy và pending không bị thay bằng summary.
- **Giới hạn:** `/api/data`, đăng nhập, báo cáo, xuất file vẫn dùng snapshot. Xuất CSV vẫn xuất toàn bộ hóa đơn thuộc chi nhánh từ snapshot hiện có, không chỉ trang/bộ lọc đang hiển thị. API dùng LIMIT/OFFSET; trang rất sâu chưa tối ưu như cursor. Session lookup vẫn có thể dựng lại snapshot nếu cache lạnh.

Benchmark `npm run bench -- 20000 5000 10` có thêm phép đo `/api/invoices` (50 dòng), không phải phép so sánh tương đương với `/api/data` vì hai endpoint trả nội dung khác nhau.

Các bước tiếp theo: API chi tiết và báo cáo riêng để bỏ lịch sử khỏi bootstrap, cursor pagination khi cần, mở rộng SQL theo nghiệp vụ, CSP cưỡng chế và kiểm thử thiết bị thật.

## POS responsive — UX bước 2

- Dưới 1024px: tìm kiếm dùng một ô duy nhất trên hàng riêng, cao 44px; các nút POS có vùng bấm tối thiểu 44×44px. Nhiều tab hóa đơn cuộn trong header, không làm tràn toàn trang.
- Điện thoại dưới 768px: chọn hàng/giỏ/thanh toán là ba màn hình. Thanh tổng tiền nằm ngoài vùng cuộn, hiện tổng số lượng và tiền sau giảm giá; nút Xem giỏ/Thanh toán chỉ chuyển màn hình, không gửi giao dịch. Giỏ trống khóa nút chuyển bước này.
- Tablet 768–1023px: danh mục dùng ba cột; khi xem giỏ hoặc thanh toán, giỏ và phần thanh toán nằm cạnh nhau. Desktop từ 1024px giữ bố cục hiện tại và tùy chọn ẩn/hiện danh mục.
- Trên mobile/tablet, phần nhập liệu thanh toán cuộn riêng; hàng nút thanh toán luôn nằm trong panel. Có dùng `100dvh` và safe-area; chưa xác nhận trên bàn phím ảo iOS/Android thực tế.
- Đã kiểm tra Chrome với viewport 320×568, 390×844, 390×480, 768×1024, 1000×700 và 1440×900 bằng dữ liệu thử, gồm giỏ dài, nhiều tab, resize và trạng thái pending. Test jsdom kiểm tra số tiền, chuyển bước không submit và bảo toàn ô tìm kiếm.
- Không thay đổi API, schema, quyền hoặc cơ chế lưu giao dịch.

## POS UX bước 3 — nhận diện, chữ và bàn phím

- POS hiển thị tên cửa hàng từ settings và chi nhánh hiện tại bằng text an toàn; tên dài tự xuống dòng. Chữ phụ trong POS/IMEI tối thiểu 12px, tăng tương phản nhãn/placeholder, tổng phải trả 24px. Không đổi theme quản lý.
- Danh mục hiển thị số sản phẩm đã tải/tổng số phù hợp, mỗi lần thêm 50 dòng. Đổi từ khóa, nhóm, người dùng hoặc chi nhánh reset giới hạn. Đây là phân lô render từ snapshot hiện có, không phải API phân trang sản phẩm.
- Thẻ hàng dùng button, có tên truy cập và focus; Enter/Space thêm hàng, giữ focus sau render. Hàng hết tồn hiển thị trạng thái nhưng khóa nút chọn.
- Phím tắt chỉ trong POS: F2 tìm hàng, F4 đơn mới, F8 tới ô nhập tiền (không lưu hóa đơn). Không chạy khi đang mở modal, đang lưu/đối soát, có pending, giữ phím hoặc dùng modifier/IME. Trên Mac có thể cần giữ Fn tùy cấu hình bàn phím.
- Chưa bổ sung lưu giỏ nháp qua reload. Vẫn cần kiểm thử screen reader, bàn phím ảo và thiết bị quầy thực tế.

## UX/UI hoàn thiện — các giai đoạn nâng cấp giao diện

Các cải tiến dưới đây không thay đổi API, schema hay cơ chế lưu giao dịch; toàn bộ được kiểm chứng bằng `npm test` (jsdom).

**Bố cục và truy cập (Accessibility)**

- Bù tỉ lệ cho `#view-pos` trên desktop (`width: calc(100vw / 1.1)`, `height: calc(100dvh / 1.1)`) để mức phóng 10% không cắt mất cạnh phải hoặc đáy khung thanh toán.
- Một `MutationObserver` duy nhất quản lý focus modal: ưu tiên `[data-autofocus]`, rồi trường nhập liệu đầu tiên, cuối cùng mới tới nút hành động; trả focus về nút đã mở modal.
- Phím tắt POS chỉ còn F2/F4/F8; F9 không còn tự động chốt đơn. `Escape` đóng modal trên cùng và xóa nhanh ô tìm kiếm đang có nội dung.
- `normalizeTitleCase()` giữ nguyên tên thương hiệu viết hoa giữa từ (`iPhone`, `iPad`, `MacBook`, `eSIM`).

**POS và giỏ hàng**

- Giỏ hàng nháp được lưu vào `sessionStorage` theo `userId` + chi nhánh và khôi phục sau khi tải lại trang; tồn kho, giá vốn và giá niêm yết được đồng bộ lại từ dữ liệu chi nhánh. Xóa nháp khi thanh toán xong hoặc đăng xuất.
- Dropdown tìm hàng và tìm khách hàng hỗ trợ `ArrowDown`/`ArrowUp`/`Enter`/`Escape` để thu ngân thao tác hoàn toàn bằng bàn phím.

**Bảng dữ liệu**

- Mọi bảng (Hàng hóa, Kiểm kho, Chuyển hàng, Hóa đơn, Nhập hàng, Khách hàng, Nhà cung cấp, Sổ quỹ) hỗ trợ sắp xếp theo cột với chỉ báo `↑`/`↓`/`↕`.
- Phân lô 50 dòng kèm nút “Xem thêm” cho Hàng hóa, Nhập hàng, Khách hàng và Sổ quỹ; đổi từ khóa, bộ lọc, chi nhánh hoặc tiêu chí sắp xếp sẽ reset về lô đầu.
- Checkbox tiêu đề chọn/bỏ chọn toàn bộ dòng hiển thị; khi có dòng được chọn, chân bảng hiện “Đã chọn X dòng · Bỏ chọn”. Trạng thái chọn tự reset khi bảng render lại.
- Nút `×` và phím `Escape` xóa nhanh từ khóa ở mọi ô tìm kiếm, gồm cả ô tìm nhà bán hàng trên cổng Super Admin.
- Danh sách Đơn hàng, Nhập hàng và Nhà cung cấp có thêm **tìm kiếm nâng cao**: nút bộ lọc trong ô tìm kiếm mở panel nhiều điều kiện (mã chứng từ, mã/tên hàng, khách hàng, mã vận đơn, IMEI, ghi chú, ghi chú hàng hóa, người tạo, địa chỉ). Các điều kiện áp dụng đồng thời (AND), chỉ chạy khi bấm “Tìm kiếm” hoặc `Enter`, đóng bằng “Thu gọn”, `Escape` hoặc bấm ra ngoài. Badge trên nút bộ lọc hiển thị số điều kiện đang áp dụng. Từ khóa nhanh vẫn chạy song song và mọi so khớp đều bỏ dấu tiếng Việt.

**Lọc, đánh dấu và xuất dữ liệu**

- Dashboard có bộ chọn kỳ (tháng này, tháng trước, 7/30 ngày, hôm nay); biểu đồ, doanh thu thuần và bảng Top hàng/Top khách cập nhật theo kỳ.
- Ngôi sao đánh dấu trên Hóa đơn và Nhập hàng được lưu vào `localStorage`, kèm bộ lọc “Đã gắn sao”.
- Xuất CSV ưu tiên các dòng đang tích chọn; nếu không chọn dòng nào thì áp dụng đúng bộ lọc và từ khóa đang hiển thị (nhóm hàng, trạng thái tồn, kỳ và loại quỹ).
- Biểu đồ báo cáo có popover khi hover hoặc focus, dùng được trên thiết bị cảm ứng thay vì chỉ dựa vào tooltip mặc định.

**Super Admin**

- Thông báo trạng thái luôn hiển thị ngoài vùng ẩn của app và tự ẩn sau 4 giây; hộp thoại xác nhận dùng chung một modal thay cho `confirm()`.
- `Escape` đóng modal đang mở; bảng nhà bán hàng thu gọn nút hành động dưới 1360px.

**Chuyển trang (View transitions)**

- `switchView()` render nội dung **khi view còn ẩn**, sau đó mới reveal — tránh khung hình rỗng gây nháy.
- Chỉ animate `opacity`/`transform` (`@keyframes viewEnter`, 180ms `cubic-bezier(0.16, 1, 0.3, 1)`); không animate `filter`, `height` hay `display`.
- Bỏ hết `style.display` ghi đè: ẩn/hiện hoàn toàn bằng class (`.hidden` + `.flex`), nên không còn layout thrash mỗi lần đổi view.
- `contain: layout style` trên `.view-container` cô lập layout; **không** dùng `content-visibility` để tránh cắt shadow và sai `scrollIntoView`.
- Vị trí cuộn từng view được lưu trong `viewScrollPositions` và khôi phục khi quay lại.
- POS ⇄ Quản lý dùng fade 150ms riêng (`#pos-layout.layout-entering`), không gắn `will-change` thường trực lên `#view-pos` (tránh giữ layer 110% viewport).
- `prefers-reduced-motion: reduce` tắt toàn bộ animation; `@media print` cũng tắt.
- Dưới 480px hoặc `prefers-reduced-transparency`, `.glass-*` bỏ `backdrop-filter` để giảm chi phí paint.

**Còn lại cần kiểm thử thủ công:** screen reader, bàn phím ảo trên iOS/Android, máy quét mã vạch và máy in tem thực tế; đo cảm giác chuyển trang trên máy quầy cấu hình thấp.
