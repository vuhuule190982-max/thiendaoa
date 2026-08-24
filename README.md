# Thiên Đạo Hỏi Đáp — Firebase + GitHub Pages

Kiến trúc triển khai duy nhất:

GitHub Pages → Firebase Authentication → Cloud Firestore → Firebase Storage → Firebase Cloud Functions

Không sử dụng backend Node.js/Express/Prisma/PostgreSQL/Redis/Socket.IO trong runtime.

## Cấu trúc
- `site/`: frontend chạy trên GitHub Pages.
- `functions/`: Firebase Cloud Functions cho các thao tác cần server-trusted logic.
- `firestore.rules`: Security Rules.
- `firestore.indexes.json`: Firestore indexes.
- `storage.rules`: Storage Rules.
- `firebase.json`: cấu hình Firebase CLI.
- `.github/workflows/pages.yml`: tự động deploy `site/` lên GitHub Pages.

## Cấu hình
Điền Firebase Web App config vào `site/firebase/config.js`. Không đưa service account/private key vào repository.
