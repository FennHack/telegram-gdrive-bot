# 🤖 Telegram Google Drive Bot

Bot Telegram untuk upload foto & video langsung ke Google Drive dengan kontrol penuh via inline button.

## ✨ Fitur

- 📤 Upload foto/video → Google Drive otomatis
- 🔗 Kirim link Drive langsung setelah upload
- 🌐/🔒 Toggle akses publik / privat
- ✏️ Rename file
- 📁 Pindah ke folder lain
- ℹ️ Info detail file (ukuran, tipe, tanggal)
- 🗑️ Hapus file dari Drive

---

## 🚀 Cara Setup

### 1. Buat Bot Telegram
1. Buka [@BotFather](https://t.me/BotFather) di Telegram
2. Ketik `/newbot` dan ikuti instruksi
3. Simpan **Bot Token** yang diberikan

### 2. Setup Google Cloud & OAuth2

#### A. Buat Project di Google Cloud Console
1. Buka [console.cloud.google.com](https://console.cloud.google.com)
2. Buat project baru
3. Aktifkan **Google Drive API**:
   - Klik "APIs & Services" → "Enable APIs"
   - Cari "Google Drive API" → Enable

#### B. Buat OAuth2 Credentials
1. Klik "APIs & Services" → "Credentials"
2. Klik "Create Credentials" → "OAuth client ID"
3. Application type: **Web application**
4. Authorized redirect URIs: tambahkan `https://developers.google.com/oauthplayground`
5. Simpan **Client ID** dan **Client Secret**

#### C. Dapatkan Refresh Token via OAuth Playground
1. Buka [developers.google.com/oauthplayground](https://developers.google.com/oauthplayground)
2. Klik ⚙️ (Settings) di kanan atas
3. Centang **"Use your own OAuth credentials"**
4. Masukkan Client ID dan Client Secret kamu
5. Di kolom kiri, cari dan pilih: `https://www.googleapis.com/auth/drive`
6. Klik **"Authorize APIs"** → login Google kamu
7. Klik **"Exchange authorization code for tokens"**
8. Simpan **Refresh Token** yang muncul

### 3. (Opsional) Dapatkan ID Folder Drive
Jika ingin upload ke folder tertentu:
1. Buka folder di Google Drive
2. URL-nya: `https://drive.google.com/drive/folders/FOLDER_ID_INI`
3. Salin bagian `FOLDER_ID_INI`

---

## 📦 Deploy ke Vercel

### A. Upload ke GitHub
```bash
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/username/nama-repo.git
git push -u origin main
```

### B. Deploy di Vercel
1. Buka [vercel.com](https://vercel.com) dan login
2. Klik **"New Project"** → import repo GitHub kamu
3. Di bagian **Environment Variables**, tambahkan semua variabel:

| Key | Value |
|-----|-------|
| `BOT_TOKEN` | Token dari BotFather |
| `GOOGLE_CLIENT_ID` | Client ID dari Google Cloud |
| `GOOGLE_CLIENT_SECRET` | Client Secret dari Google Cloud |
| `GOOGLE_REDIRECT_URI` | `https://developers.google.com/oauthplayground` |
| `GOOGLE_REFRESH_TOKEN` | Refresh Token dari OAuth Playground |
| `DRIVE_FOLDER_ID` | (Opsional) ID folder Drive |

4. Klik **Deploy**
5. Catat URL deployment (contoh: `https://nama-project.vercel.app`)

### C. Set Webhook Telegram
Setelah deploy berhasil, jalankan perintah ini (ganti nilai-nilainya):

```bash
BOT_TOKEN=your_token VERCEL_URL=https://nama-project.vercel.app node setup-webhook.js
```

Atau buka langsung di browser:
```
https://api.telegram.org/botYOUR_TOKEN/setWebhook?url=https://nama-project.vercel.app/api/webhook
```

---

## 🧪 Test Lokal (Opsional)

```bash
# Install dependencies
npm install

# Salin template env
cp .env.example .env
# Edit .env dan isi semua nilai

# Jalankan dalam mode polling (tanpa webhook)
npm run dev
```

---

## 📁 Struktur File

```
telegram-gdrive-bot/
├── api/
│   └── webhook.js      # Endpoint Vercel (handler webhook)
├── bot.js              # Logic utama bot
├── setup-webhook.js    # Script set webhook
├── vercel.json         # Konfigurasi Vercel
├── package.json
├── .env.example        # Template environment variables
├── .gitignore
└── README.md
```

---

## ❓ FAQ

**Bot tidak merespons setelah deploy?**
Pastikan webhook sudah diset dengan benar. Cek status webhook:
```
https://api.telegram.org/botYOUR_TOKEN/getWebhookInfo
```

**File terlalu besar tidak bisa diupload?**
Telegram membatasi ukuran file yang bisa didownload via bot (max ~20MB untuk foto, ~50MB untuk video via API biasa). Untuk file lebih besar, gunakan Telegram Bot API lokal.

**Refresh token expired?**
Ulangi langkah C di OAuth Playground untuk mendapatkan refresh token baru.
