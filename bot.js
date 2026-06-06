const { Telegraf, Markup } = require('telegraf');
const { google } = require('googleapis');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const os = require('os');

const bot = new Telegraf(process.env.BOT_TOKEN);

// ── OAuth2 Client ──────────────────────────────────────────────────────────────
function getOAuthClient() {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  oauth2Client.setCredentials({
    refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
  });
  return oauth2Client;
}

function getDriveClient() {
  return google.drive({ version: 'v3', auth: getOAuthClient() });
}

// ── Helpers ────────────────────────────────────────────────────────────────────
async function downloadFile(url, destPath) {
  const response = await axios({ url, method: 'GET', responseType: 'stream' });
  return new Promise((resolve, reject) => {
    const writer = fs.createWriteStream(destPath);
    response.data.pipe(writer);
    writer.on('finish', resolve);
    writer.on('error', reject);
  });
}

async function uploadToDrive(filePath, fileName, mimeType, folderId) {
  const drive = getDriveClient();
  const fileMetadata = {
    name: fileName,
    parents: folderId ? [folderId] : [],
  };
  const media = {
    mimeType,
    body: fs.createReadStream(filePath),
  };
  const file = await drive.files.create({
    resource: fileMetadata,
    media,
    fields: 'id, name, webViewLink, size, mimeType',
  });
  return file.data;
}

async function getFileInfo(fileId) {
  const drive = getDriveClient();
  const file = await drive.files.get({
    fileId,
    fields: 'id, name, webViewLink, size, mimeType, createdTime, modifiedTime, permissions',
  });
  return file.data;
}

async function setFilePublic(fileId, isPublic) {
  const drive = getDriveClient();
  if (isPublic) {
    await drive.permissions.create({
      fileId,
      resource: { role: 'reader', type: 'anyone' },
    });
  } else {
    const perms = await drive.permissions.list({ fileId, fields: 'permissions(id,type)' });
    for (const perm of perms.data.permissions || []) {
      if (perm.type === 'anyone') {
        await drive.permissions.delete({ fileId, permissionId: perm.id });
      }
    }
  }
}

async function isFilePublic(fileId) {
  const drive = getDriveClient();
  const perms = await drive.permissions.list({ fileId, fields: 'permissions(type,role)' });
  return (perms.data.permissions || []).some(
    (p) => p.type === 'anyone' && p.role === 'reader'
  );
}

async function renameFile(fileId, newName) {
  const drive = getDriveClient();
  await drive.files.update({ fileId, resource: { name: newName } });
}

async function deleteFile(fileId) {
  const drive = getDriveClient();
  await drive.files.delete({ fileId });
}

async function listFolders() {
  const drive = getDriveClient();
  const res = await drive.files.list({
    q: "mimeType='application/vnd.google-apps.folder' and trashed=false",
    fields: 'files(id, name)',
    pageSize: 20,
  });
  return res.data.files || [];
}

async function moveFile(fileId, newFolderId) {
  const drive = getDriveClient();
  const file = await drive.files.get({ fileId, fields: 'parents' });
  const previousParents = (file.data.parents || []).join(',');
  await drive.files.update({
    fileId,
    addParents: newFolderId,
    removeParents: previousParents,
    fields: 'id, parents',
  });
}

function formatBytes(bytes) {
  if (!bytes) return 'Unknown';
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
}

function fileMenuButtons(fileId, isPublic) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('🔗 Salin Link', `copy_${fileId}`),
      Markup.button.callback(isPublic ? '🔒 Jadikan Privat' : '🌐 Jadikan Publik', `toggle_${fileId}`),
    ],
    [
      Markup.button.callback('✏️ Rename', `rename_${fileId}`),
      Markup.button.callback('📁 Pindah Folder', `move_${fileId}`),
    ],
    [
      Markup.button.callback('ℹ️ Info File', `info_${fileId}`),
      Markup.button.callback('🗑️ Hapus', `delete_${fileId}`),
    ],
  ]);
}

// ── State sederhana untuk rename/move ─────────────────────────────────────────
const pendingActions = {};

// ── /start ────────────────────────────────────────────────────────────────────
bot.start((ctx) => {
  ctx.reply(
    `👋 Halo! Saya bot Google Drive kamu.\n\n` +
      `Kirim foto atau video, dan saya akan:\n` +
      `• Upload otomatis ke Google Drive\n` +
      `• Kirim link-nya ke kamu\n` +
      `• Beri kontrol penuh: publik/privat, rename, pindah, hapus\n\n` +
      `📤 Langsung saja kirim file-nya!`,
    {  }
  );
});

// ── /help ─────────────────────────────────────────────────────────────────────
bot.command('help', (ctx) => {
  ctx.reply(
    `📖 Panduan Bot Drive\n\n` +
      `Upload: Kirim foto/video langsung\n` +
      `Tombol setelah upload:\n` +
      `• 🔗 Salin Link – dapatkan link Drive\n` +
      `• 🌐/🔒 Toggle – ubah akses publik/privat\n` +
      `• ✏️ Rename – ganti nama file\n` +
      `• 📁 Pindah Folder – pindah ke folder lain\n` +
      `• ℹ️ Info – lihat detail file\n` +
      `• 🗑️ Hapus – hapus dari Drive`,
    {  }
  );
});

// ── Handler upload media ───────────────────────────────────────────────────────
async function handleMedia(ctx, fileId, fileName, mimeType) {
  const statusMsg = await ctx.reply('⏳ Mengunduh file...');
  const tmpPath = path.join(os.tmpdir(), fileName);

  try {
    const fileLink = await ctx.telegram.getFileLink(fileId);
    await downloadFile(fileLink.href, tmpPath);

    await ctx.telegram.editMessageText(
      ctx.chat.id, statusMsg.message_id, null, '☁️ Mengupload ke Google Drive...'
    );

    const driveFile = await uploadToDrive(tmpPath, fileName, mimeType, process.env.DRIVE_FOLDER_ID || null);
    fs.unlinkSync(tmpPath);

    const pub = await isFilePublic(driveFile.id);

    const shareLink = `https://drive.google.com/file/d/${driveFile.id}/view?usp=sharing`;
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      `✅ Upload berhasil!\n\n` +
        `📄 Nama: ${driveFile.name}\n` +
        `🔗 Link: ${shareLink}\n` +
        `👁️ Akses: ${pub ? 'Publik 🌐' : 'Privat 🔒'}\n\n` +
        `Gunakan tombol di bawah untuk mengelola file:`,
      {
        ...fileMenuButtons(driveFile.id, pub),
      }
    );
  } catch (err) {
    console.error(err);
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    await ctx.telegram.editMessageText(
      ctx.chat.id, statusMsg.message_id, null,
      `❌ Gagal upload: ${err.message}`
    );
  }
}

bot.on('photo', async (ctx) => {
  const photo = ctx.message.photo[ctx.message.photo.length - 1];
  const ext = 'jpg';
  const fileName = `photo_${Date.now()}.${ext}`;
  await handleMedia(ctx, photo.file_id, fileName, 'image/jpeg');
});

bot.on('video', async (ctx) => {
  const video = ctx.message.video;
  const ext = video.mime_type?.split('/')[1] || 'mp4';
  const fileName = `video_${Date.now()}.${ext}`;
  await handleMedia(ctx, video.file_id, fileName, video.mime_type || 'video/mp4');
});

bot.on('document', async (ctx) => {
  const doc = ctx.message.document;
  const mime = doc.mime_type || 'application/octet-stream';
  if (!mime.startsWith('image/') && !mime.startsWith('video/')) {
    return ctx.reply('⚠️ Saat ini hanya mendukung file foto dan video.');
  }
  const fileName = doc.file_name || `file_${Date.now()}`;
  await handleMedia(ctx, doc.file_id, fileName, mime);
});

// ── Callback: salin link ───────────────────────────────────────────────────────
bot.action(/^copy_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    const info = await getFileInfo(fileId);
    await ctx.answerCbQuery();
    await ctx.reply(`🔗 Link file:
${`https://drive.google.com/file/d/${fileId}/view?usp=sharing`}`, {  });
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal mendapatkan link');
  }
});

// ── Callback: toggle publik/privat ────────────────────────────────────────────
bot.action(/^toggle_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    const pub = await isFilePublic(fileId);
    await setFilePublic(fileId, !pub);
    const newPub = !pub;
    await ctx.answerCbQuery(newPub ? '🌐 File sekarang Publik' : '🔒 File sekarang Privat');

    const info = await getFileInfo(fileId);
    const shareLink2 = `https://drive.google.com/file/d/${fileId}/view?usp=sharing`;
    await ctx.editMessageText(
      `✅ Akses diperbarui!\n\n` +
        `📄 Nama: ${info.name}\n` +
        `🔗 Link: ${shareLink2}\n` +
        `👁️ Akses: ${newPub ? 'Publik 🌐' : 'Privat 🔒'}\n\n` +
        `Gunakan tombol di bawah untuk mengelola file:`,
      {
        ...fileMenuButtons(fileId, newPub),
      }
    );
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal mengubah akses');
  }
});

// ── Callback: info file ───────────────────────────────────────────────────────
bot.action(/^info_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    const info = await getFileInfo(fileId);
    const pub = await isFilePublic(fileId);
    await ctx.answerCbQuery();
    await ctx.reply(
      `ℹ️ Info File

` +
        `📄 Nama: ${info.name}\n` +
        `📦 Ukuran: ${formatBytes(info.size)}\n` +
        `🗂️ Tipe: ${info.mimeType}\n` +
        `👁️ Akses: ${pub ? 'Publik 🌐' : 'Privat 🔒'}\n` +
        `📅 Dibuat: ${new Date(info.createdTime).toLocaleString('id-ID')}\n` +
        `✏️ Diubah: ${new Date(info.modifiedTime).toLocaleString('id-ID')}\n` +
        `🔗 Link: ${`https://drive.google.com/file/d/${fileId}/view?usp=sharing`}`,
      {  }
    );
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal mengambil info');
  }
});

// ── Callback: hapus file ──────────────────────────────────────────────────────
bot.action(/^delete_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  await ctx.reply(
    '⚠️ Yakin ingin menghapus file ini dari Google Drive?\nTindakan ini tidak bisa dibatalkan!',
    {
      ,
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('✅ Ya, Hapus', `confirmdelete_${fileId}`),
          Markup.button.callback('❌ Batal', 'cancel'),
        ],
      ]),
    }
  );
});

bot.action(/^confirmdelete_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    await deleteFile(fileId);
    await ctx.answerCbQuery('🗑️ File berhasil dihapus');
    await ctx.editMessageText('🗑️ File telah dihapus dari Google Drive.', {  });
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal menghapus file');
  }
});

// ── Callback: rename ──────────────────────────────────────────────────────────
bot.action(/^rename_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  pendingActions[ctx.from.id] = { action: 'rename', fileId };
  await ctx.reply('✏️ Kirim nama baru untuk file ini (dengan ekstensinya, contoh: `video_baru.mp4`):', {
    ,
    ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'cancel')]]),
  });
});

// ── Callback: pindah folder ───────────────────────────────────────────────────
bot.action(/^move_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  try {
    const folders = await listFolders();
    if (folders.length === 0) {
      return ctx.reply('📁 Tidak ada folder di Drive kamu. Buat folder dulu di Google Drive.');
    }
    const buttons = folders.map((f) => [
      Markup.button.callback(`📁 ${f.name}`, `moveto_${fileId}_${f.id}`),
    ]);
    buttons.push([Markup.button.callback('❌ Batal', 'cancel')]);
    await ctx.reply('📁 Pilih folder tujuan:', Markup.inlineKeyboard(buttons));
  } catch (e) {
    await ctx.reply('❌ Gagal mengambil daftar folder: ' + e.message);
  }
});

bot.action(/^moveto_([^_]+)_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  const folderId = ctx.match[2];
  try {
    await moveFile(fileId, folderId);
    await ctx.answerCbQuery('✅ File berhasil dipindahkan');
    await ctx.editMessageText('📁 File berhasil dipindahkan ke folder yang dipilih.', {
      ,
    });
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal memindahkan file');
  }
});

// ── Callback: batal ───────────────────────────────────────────────────────────
bot.action('cancel', async (ctx) => {
  delete pendingActions[ctx.from.id];
  await ctx.answerCbQuery('Dibatalkan');
  await ctx.editMessageText('❌ Aksi dibatalkan.');
});

// ── Handler teks (untuk rename) ───────────────────────────────────────────────
bot.on('text', async (ctx) => {
  const pending = pendingActions[ctx.from.id];
  if (!pending) return;

  if (pending.action === 'rename') {
    const newName = ctx.message.text.trim();
    try {
      await renameFile(pending.fileId, newName);
      delete pendingActions[ctx.from.id];
      const info = await getFileInfo(pending.fileId);
      const pub = await isFilePublic(pending.fileId);
      const shareLink3 = `https://drive.google.com/file/d/${pending.fileId}/view?usp=sharing`;
      await ctx.reply(
        `✅ File berhasil direname!\n\n` +
          `📄 Nama baru: ${info.name}\n` +
          `🔗 Link: ${shareLink3}`,
        {
          ...fileMenuButtons(pending.fileId, pub),
        }
      );
    } catch (e) {
      await ctx.reply('❌ Gagal rename: ' + e.message);
    }
  }
});

module.exports = bot;
