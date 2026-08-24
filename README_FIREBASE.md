# Thiên Đạo Hỏi Đáp — Firebase/GitHub Pages

Bản này dùng **GitHub Pages + Firebase Authentication + Cloud Firestore + Firebase Storage + Cloud Functions**. Không có backend Node.js/Express/Prisma/PostgreSQL/Redis/Socket.IO trong runtime.

## Cấu trúc mới

- `site/index.html` — frontend giữ giao diện cũ, chạy dưới GitHub Pages.
- `site/firebase/config.js` — Firebase Web config (chỉ config public, không phải private key).
- `site/firebase/bridge.js` — lớp tương thích API cũ → Firebase.
- `firebase/firestore.rules` — Security Rules.
- `firebase/firestore.indexes.json` — composite indexes.
- `firebase/storage.rules` — giới hạn upload ảnh.
- `functions/index.js` — các thao tác cần server trust: EXP, public ID, vote/thanks, chọn hay nhất, role, ban, audit...
- `functions/package.json` — runtime Functions.
- `.github/workflows/pages.yml` — deploy thư mục `site` lên GitHub Pages.
- Không còn thư mục `backend/`; project này chỉ chứa frontend GitHub Pages và các tài nguyên Firebase cần thiết.

## Cấu hình Firebase

1. Tạo Firebase project.
2. Authentication → Sign-in method → bật Email/Password.
3. Firestore Database → tạo database.
4. Storage → bật nếu frontend cần ảnh.
5. Project settings → Web app → lấy Firebase config.
6. Dán config vào `site/firebase/config.js`.
7. Deploy rules/indexes/functions:

```bash
npm install
cd functions
npm install
cd ..
firebase login
firebase use <PROJECT_ID>
firebase deploy --only firestore:rules,firestore:indexes,storage,functions
```

> Không commit service-account JSON/private key. Firebase Web config có thể nằm trong frontend.

## Tạo ADMIN lần đầu

Không có admin password hardcode trong frontend.

Sau khi có một tài khoản Firebase, dùng Firebase Admin SDK ở máy quản trị để set custom claim `role: ADMIN` cho UID của tài khoản đó. Có thể dùng Firebase Console/Cloud Shell hoặc một script Admin SDK chạy ngoài frontend. Sau khi đổi role, đăng xuất/đăng nhập lại để token claim mới được nhận.

## GitHub Pages

Workflow đã sẵn trong `.github/workflows/pages.yml`.

- Push branch `main`.
- GitHub → Settings → Pages → Source: **GitHub Actions**.
- Artifact `site/` được publish thành website.
- Với repo `vuhuule190982-max/thien-dao`, URL dự kiến:
  `https://vuhuule190982-max.github.io/thien-dao/`

Không có request runtime tới `localhost`.

## Dữ liệu

Không dùng `localStorage` làm database. Firebase Auth giữ session; Firestore giữ profile/câu hỏi/trả lời/vote/thanks/notification/inventory/audit.

Public ID được cấp bởi Cloud Functions + Firestore transaction:
`U000001`, `Q000001`, `A000001`, `N000001`...

## Logic kinh tế

- Câu hỏi chỉ nhận reward 10/20/30/40/50/60 EXP.
- EXP bị trừ server-side bằng Cloud Function.
- Mỗi câu trả lời nhận 50% quỹ.
- Chọn Hay nhất nhận 50% còn lại.
- Vote/Thanks dùng document ID `{answerId}_{uid}` để chống duplicate.
- Không tin EXP/role/Linh Thạch do client gửi lên.

## Realtime

Home question list và badge notification dùng Firestore `onSnapshot`. Listener chỉ giới hạn 50 câu hỏi / 30 notification gần nhất.

## Firebase free tier

Thiết kế cố tình giới hạn:
- danh sách 50/30 document,
- search bounded,
- pagination/listener giới hạn,
- không tải toàn bộ collection,
- không dùng Socket.IO,
- không dùng Redis,
- không tạo một document khổng lồ.

Realtime listeners và Cloud Functions vẫn tiêu tốn quota/usage. Khi website lớn, cần theo dõi Firebase Usage/Billing.

## Chức năng chưa thể hoàn toàn 1:1

Firestore không có JOIN/SQL transaction kiểu PostgreSQL. Quan hệ được biểu diễn bằng public IDs + Firebase UID và truy vấn có index. Những thao tác cần server trust được chuyển sang callable Functions.

Một số chức năng cũ như Session/PasswordResetToken không còn cần collection riêng vì Firebase Authentication quản lý session/password reset.

## Migration PostgreSQL → Firestore

Bản này **không tự ý xóa PostgreSQL** và chưa chạy migration dữ liệu cũ vì không có quyền truy cập database hiện tại trong GitHub Pages.

Nếu database cũ có dữ liệu thật, cần export dữ liệu trước rồi chạy migration một lần bằng Admin SDK/Cloud Shell. Không đưa `DATABASE_URL` hoặc service account vào frontend.

## Kiểm thử máy A / máy B

1. Máy A đăng ký tài khoản.
2. Máy A tạo câu hỏi.
3. Máy B mở URL GitHub Pages → đăng nhập tài khoản khác.
4. Câu hỏi xuất hiện từ Firestore.
5. Máy B trả lời/vote/cảm ơn.
6. Máy A refresh hoặc đang mở trang sẽ nhận dữ liệu qua Firestore.
7. Kiểm tra Firestore Console để xác nhận document thực sự được tạo.

