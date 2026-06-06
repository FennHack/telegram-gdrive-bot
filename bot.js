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
  oauth2Client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
  return oauth2Client;
}
function getDriveClient() {
  return google.drive({ version: 'v3', auth: getOAuthClient() });
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function shareLink(fileId) {
  return `https://drive.google.com/file/d/${fileId}/view?usp=sharing`;
}
function downloadLink(fileId) {
  return `https://drive.google.com/uc?id=${fileId}&export=download`;
}
function formatBytes(bytes) {
  if (!bytes) return 'Unknown';
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
}

async function dlFile(url, destPath) {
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
  const file = await drive.files.create({
    resource: { name: fileName, parents: folderId ? [folderId] : [] },
    media: { mimeType, body: fs.createReadStream(filePath) },
    fields: 'id, name, size, mimeType',
  });
  return file.data;
}

async function getFileInfo(fileId) {
  const drive = getDriveClient();
  const file = await drive.files.get({
    fileId,
    fields: 'id, name, size, mimeType, createdTime, modifiedTime, starred, trashed',
  });
  return file.data;
}

async function isFilePublic(fileId) {
  const drive = getDriveClient();
  const perms = await drive.permissions.list({ fileId, fields: 'permissions(type,role)' });
  return (perms.data.permissions || []).some(p => p.type === 'anyone' && p.role === 'reader');
}

async function setFilePublic(fileId, isPublic) {
  const drive = getDriveClient();
  if (isPublic) {
    await drive.permissions.create({ fileId, resource: { role: 'reader', type: 'anyone' } });
  } else {
    const perms = await drive.permissions.list({ fileId, fields: 'permissions(id,type)' });
    for (const perm of perms.data.permissions || []) {
      if (perm.type === 'anyone') await drive.permissions.delete({ fileId, permissionId: perm.id });
    }
  }
}

async function renameFile(fileId, newName) {
  const drive = getDriveClient();
  await drive.files.update({ fileId, resource: { name: newName } });
}

async function deleteFile(fileId) {
  const drive = getDriveClient();
  await drive.files.delete({ fileId });
}

async function trashFile(fileId) {
  const drive = getDriveClient();
  await drive.files.update({ fileId, resource: { trashed: true } });
}

async function starFile(fileId, starred) {
  const drive = getDriveClient();
  await drive.files.update({ fileId, resource: { starred } });
}

async function duplicateFile(fileId, name) {
  const drive = getDriveClient();
  const copy = await drive.files.copy({
    fileId,
    resource: { name: `Salinan dari ${name}` },
    fields: 'id, name',
  });
  return copy.data;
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
  await drive.files.update({ fileId, addParents: newFolderId, removeParents: previousParents, fields: 'id' });
}

async function createFolder(name) {
  const drive = getDriveClient();
  const folder = await drive.files.create({
    resource: { name, mimeType: 'application/vnd.google-apps.folder' },
    fields: 'id, name',
  });
  return folder.data;
}

async function listFiles(pageSize = 10, query = null) {
  const drive = getDriveClient();
  const q = query
    ? `name contains '${query}' and trashed=false`
    : `mimeType != 'application/vnd.google-apps.folder' and trashed=false`;
  const res = await drive.files.list({
    q,
    fields: 'files(id, name, mimeType, size, modifiedTime)',
    pageSize,
    orderBy: 'modifiedTime desc',
  });
  return res.data.files || [];
}

async function getStorageQuota() {
  const drive = getDriveClient();
  const res = await drive.about.get({ fields: 'storageQuota' });
  return res.data.storageQuota;
}

// ── Tombol menu file ────────────────────────────────────────────────────────────
function fileMenuButtons(fileId, isPublic, isStarred = false) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('🔗 Salin Link', `copy_${fileId}`),
      Markup.button.callback('📥 Link Download', `dllink_${fileId}`),
    ],
    [
      Markup.button.callback(isPublic ? '🔒 Jadikan Privat' : '🌐 Jadikan Publik', `toggle_${fileId}`),
      Markup.button.callback(isStarred ? '★ Hapus Bintang' : '⭐ Bintangi', `star_${fileId}`),
    ],
    [
      Markup.button.callback('✏️ Rename', `rename_${fileId}`),
      Markup.button.callback('📋 Duplikat', `dup_${fileId}`),
    ],
    [
      Markup.button.callback('📁 Pindah Folder', `move_${fileId}`),
      Markup.button.callback('ℹ️ Info File', `info_${fileId}`),
    ],
    [
      Markup.button.callback('🗑️ Hapus Permanen', `delete_${fileId}`),
      Markup.button.callback('🗑️ Pindah ke Sampah', `trash_${fileId}`),
    ],
  ]);
}

// ── State untuk input user ─────────────────────────────────────────────────────
const pendingActions = {};

// ── /start ─────────────────────────────────────────────────────────────────────
bot.start((ctx) => {
  ctx.reply(
    '👋 Halo! Saya bot Google Drive kamu.\n\n' +
    'Kirim foto atau video untuk langsung diupload ke Drive.\n\n' +
    'Perintah tersedia:\n' +
    '/drive - Lihat daftar file terbaru\n' +
    '/cari - Cari file di Drive\n' +
    '/storage - Lihat sisa storage\n' +
    '/newfolder - Buat folder baru\n' +
    '/help - Bantuan lengkap\n\n' +
    '📤 Langsung kirim file untuk upload!'
  );
});

// ── /help ──────────────────────────────────────────────────────────────────────
bot.command('help', (ctx) => {
  ctx.reply(
    '📖 Panduan Bot Drive\n\n' +
    'Upload: Kirim foto/video/dokumen langsung\n\n' +
    'Tombol setelah upload:\n' +
    '• 🔗 Salin Link - link view\n' +
    '• 📥 Link Download - link download langsung\n' +
    '• 🌐/🔒 Toggle akses publik/privat\n' +
    '• ⭐ Bintangi/hapus bintang file\n' +
    '• ✏️ Rename - ganti nama\n' +
    '• 📋 Duplikat - salin file\n' +
    '• 📁 Pindah Folder\n' +
    '• ℹ️ Info detail file\n' +
    '• 🗑️ Hapus permanen / pindah ke sampah\n\n' +
    'Perintah:\n' +
    '/drive - 10 file terbaru\n' +
    '/cari [kata] - cari file\n' +
    '/storage - info penyimpanan\n' +
    '/newfolder [nama] - buat folder'
  );
});

// ── /storage ───────────────────────────────────────────────────────────────────
bot.command('storage', async (ctx) => {
  try {
    const quota = await getStorageQuota();
    const used = parseInt(quota.usage || 0);
    const total = parseInt(quota.limit || 0);
    const inDrive = parseInt(quota.usageInDrive || 0);
    const inTrash = parseInt(quota.usageInDriveTrash || 0);
    const pct = total > 0 ? ((used / total) * 100).toFixed(1) : '?';
    const bar = total > 0
      ? '█'.repeat(Math.round(used / total * 20)) + '░'.repeat(20 - Math.round(used / total * 20))
      : '░░░░░░░░░░░░░░░░░░░░';
    await ctx.reply(
      '📊 Info Storage Google Drive\n\n' +
      `[${bar}] ${pct}%\n\n` +
      `📦 Terpakai: ${formatBytes(used)} / ${formatBytes(total)}\n` +
      `📂 Di Drive: ${formatBytes(inDrive)}\n` +
      `🗑️ Di Sampah: ${formatBytes(inTrash)}\n` +
      `✅ Sisa: ${formatBytes(total - used)}`
    );
  } catch (e) {
    ctx.reply('❌ Gagal mengambil info storage: ' + e.message);
  }
});

// ── /drive ─────────────────────────────────────────────────────────────────────
bot.command('drive', async (ctx) => {
  try {
    const files = await listFiles(10);
    if (files.length === 0) return ctx.reply('📂 Drive kamu kosong.');
    let msg = '📂 10 File Terbaru di Drive\n\n';
    const buttons = [];
    files.forEach((f, i) => {
      msg += `${i + 1}. ${f.name}\n   ${formatBytes(f.size)} • ${new Date(f.modifiedTime).toLocaleDateString('id-ID')}\n`;
      buttons.push([Markup.button.callback(`📄 ${f.name.substring(0, 30)}`, `info_${f.id}`)]);
    });
    buttons.push([Markup.button.callback('🔍 Cari File', 'search_prompt')]);
    await ctx.reply(msg, Markup.inlineKeyboard(buttons));
  } catch (e) {
    ctx.reply('❌ Gagal mengambil daftar file: ' + e.message);
  }
});

// ── /cari ──────────────────────────────────────────────────────────────────────
bot.command('cari', async (ctx) => {
  const query = ctx.message.text.replace('/cari', '').trim();
  if (!query) {
    pendingActions[ctx.from.id] = { action: 'search' };
    return ctx.reply('🔍 Ketik kata kunci yang ingin dicari:');
  }
  await doSearch(ctx, query);
});

async function doSearch(ctx, query) {
  try {
    const files = await listFiles(10, query);
    if (files.length === 0) return ctx.reply(`🔍 Tidak ada file dengan nama "${query}".`);
    let msg = `🔍 Hasil pencarian: "${query}"\n\n`;
    const buttons = [];
    files.forEach((f, i) => {
      msg += `${i + 1}. ${f.name}\n   ${formatBytes(f.size)}\n`;
      buttons.push([Markup.button.callback(`📄 ${f.name.substring(0, 30)}`, `info_${f.id}`)]);
    });
    await ctx.reply(msg, Markup.inlineKeyboard(buttons));
  } catch (e) {
    ctx.reply('❌ Gagal mencari file: ' + e.message);
  }
}

// ── /newfolder ─────────────────────────────────────────────────────────────────
bot.command('newfolder', async (ctx) => {
  const name = ctx.message.text.replace('/newfolder', '').trim();
  if (!name) {
    pendingActions[ctx.from.id] = { action: 'newfolder' };
    return ctx.reply('🗂️ Ketik nama folder yang ingin dibuat:');
  }
  try {
    const folder = await createFolder(name);
    await ctx.reply(
      '✅ Folder berhasil dibuat!\n\n' +
      `🗂️ Nama: ${folder.name}\n` +
      `🔗 Link: https://drive.google.com/drive/folders/${folder.id}`
    );
  } catch (e) {
    ctx.reply('❌ Gagal membuat folder: ' + e.message);
  }
});

// ── Handler upload media ───────────────────────────────────────────────────────
async function handleMedia(ctx, fileId, fileName, mimeType) {
  const statusMsg = await ctx.reply('⏳ Mengunduh file...');
  const tmpPath = path.join(os.tmpdir(), fileName);
  try {
    const fileLink = await ctx.telegram.getFileLink(fileId);
    await dlFile(fileLink.href, tmpPath);
    await ctx.telegram.editMessageText(ctx.chat.id, statusMsg.message_id, null, '☁️ Mengupload ke Google Drive...');
    const driveFile = await uploadToDrive(tmpPath, fileName, mimeType, process.env.DRIVE_FOLDER_ID || null);
    fs.unlinkSync(tmpPath);
    const pub = await isFilePublic(driveFile.id);
    const info = await getFileInfo(driveFile.id);
    await ctx.telegram.editMessageText(
      ctx.chat.id, statusMsg.message_id, null,
      '✅ Upload berhasil!\n\n' +
      `📄 Nama: ${driveFile.name}\n` +
      `📦 Ukuran: ${formatBytes(driveFile.size)}\n` +
      `🔗 Link: ${shareLink(driveFile.id)}\n` +
      `👁️ Akses: ${pub ? 'Publik 🌐' : 'Privat 🔒'}\n\n` +
      'Gunakan tombol di bawah untuk mengelola file:',
      fileMenuButtons(driveFile.id, pub, info.starred)
    );
  } catch (err) {
    console.error(err);
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    await ctx.telegram.editMessageText(ctx.chat.id, statusMsg.message_id, null, '❌ Gagal upload: ' + err.message);
  }
}

bot.on('photo', async (ctx) => {
  const photo = ctx.message.photo[ctx.message.photo.length - 1];
  await handleMedia(ctx, photo.file_id, `photo_${Date.now()}.jpg`, 'image/jpeg');
});
bot.on('video', async (ctx) => {
  const video = ctx.message.video;
  const ext = video.mime_type?.split('/')[1] || 'mp4';
  await handleMedia(ctx, video.file_id, `video_${Date.now()}.${ext}`, video.mime_type || 'video/mp4');
});
bot.on('document', async (ctx) => {
  const doc = ctx.message.document;
  const mime = doc.mime_type || 'application/octet-stream';
  await handleMedia(ctx, doc.file_id, doc.file_name || `file_${Date.now()}`, mime);
});

// ── Callback: salin link ───────────────────────────────────────────────────────
bot.action(/^copy_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  await ctx.reply('🔗 Link file:\n' + shareLink(fileId));
});

// ── Callback: link download ────────────────────────────────────────────────────
bot.action(/^dllink_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  await ctx.reply('📥 Link download langsung:\n' + downloadLink(fileId));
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
    await ctx.editMessageText(
      '✅ Akses diperbarui!\n\n' +
      `📄 Nama: ${info.name}\n` +
      `🔗 Link: ${shareLink(fileId)}\n` +
      `👁️ Akses: ${newPub ? 'Publik 🌐' : 'Privat 🔒'}\n\n` +
      'Gunakan tombol di bawah untuk mengelola file:',
      fileMenuButtons(fileId, newPub, info.starred)
    );
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal mengubah akses');
  }
});

// ── Callback: bintang ─────────────────────────────────────────────────────────
bot.action(/^star_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    const info = await getFileInfo(fileId);
    const newStarred = !info.starred;
    await starFile(fileId, newStarred);
    await ctx.answerCbQuery(newStarred ? '⭐ File dibintangi!' : '★ Bintang dihapus');
    const pub = await isFilePublic(fileId);
    const updatedInfo = await getFileInfo(fileId);
    await ctx.editMessageText(
      '✅ Status bintang diperbarui!\n\n' +
      `📄 Nama: ${updatedInfo.name}\n` +
      `🔗 Link: ${shareLink(fileId)}\n` +
      `⭐ Bintang: ${newStarred ? 'Ya' : 'Tidak'}\n\n` +
      'Gunakan tombol di bawah untuk mengelola file:',
      fileMenuButtons(fileId, pub, newStarred)
    );
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal mengubah bintang');
  }
});

// ── Callback: duplikat ────────────────────────────────────────────────────────
bot.action(/^dup_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    const info = await getFileInfo(fileId);
    await ctx.answerCbQuery('📋 Menduplikat file...');
    const copy = await duplicateFile(fileId, info.name);
    await ctx.reply(
      '📋 File berhasil diduplikat!\n\n' +
      `📄 Nama: ${copy.name}\n` +
      `🔗 Link: ${shareLink(copy.id)}`,
      fileMenuButtons(copy.id, false, false)
    );
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal menduplikat file');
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
      'ℹ️ Info File\n\n' +
      `📄 Nama: ${info.name}\n` +
      `📦 Ukuran: ${formatBytes(info.size)}\n` +
      `🗂️ Tipe: ${info.mimeType}\n` +
      `👁️ Akses: ${pub ? 'Publik 🌐' : 'Privat 🔒'}\n` +
      `⭐ Bintang: ${info.starred ? 'Ya' : 'Tidak'}\n` +
      `📅 Dibuat: ${new Date(info.createdTime).toLocaleString('id-ID')}\n` +
      `✏️ Diubah: ${new Date(info.modifiedTime).toLocaleString('id-ID')}\n` +
      `🔗 Link: ${shareLink(fileId)}\n` +
      `📥 Download: ${downloadLink(fileId)}`,
      fileMenuButtons(fileId, pub, info.starred)
    );
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal mengambil info');
  }
});

// ── Callback: hapus permanen ──────────────────────────────────────────────────
bot.action(/^delete_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  await ctx.reply(
    '⚠️ Yakin ingin MENGHAPUS PERMANEN file ini?\nTindakan ini tidak bisa dibatalkan!',
    Markup.inlineKeyboard([
      [Markup.button.callback('✅ Ya, Hapus Permanen', `confirmdelete_${fileId}`), Markup.button.callback('❌ Batal', 'cancel')],
    ])
  );
});
bot.action(/^confirmdelete_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    await deleteFile(fileId);
    await ctx.answerCbQuery('🗑️ File berhasil dihapus');
    await ctx.editMessageText('🗑️ File telah dihapus permanen dari Google Drive.');
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal menghapus file');
  }
});

// ── Callback: pindah ke sampah ────────────────────────────────────────────────
bot.action(/^trash_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  try {
    await trashFile(fileId);
    await ctx.answerCbQuery('🗑️ Dipindahkan ke sampah');
    await ctx.editMessageText('🗑️ File dipindahkan ke Sampah Drive. Kamu bisa restore dari Google Drive.');
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal memindahkan ke sampah');
  }
});

// ── Callback: rename ──────────────────────────────────────────────────────────
bot.action(/^rename_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  pendingActions[ctx.from.id] = { action: 'rename', fileId };
  await ctx.reply(
    '✏️ Kirim nama baru untuk file ini (dengan ekstensinya, contoh: video_baru.mp4):',
    Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'cancel')]])
  );
});

// ── Callback: pindah folder ───────────────────────────────────────────────────
bot.action(/^move_(.+)$/, async (ctx) => {
  const fileId = ctx.match[1];
  await ctx.answerCbQuery();
  try {
    const folders = await listFolders();
    if (folders.length === 0) return ctx.reply('📁 Tidak ada folder di Drive. Buat dulu dengan /newfolder');
    const buttons = folders.map(f => [Markup.button.callback(`📁 ${f.name}`, `moveto_${fileId}_${f.id}`)]);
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
    await ctx.editMessageText('📁 File berhasil dipindahkan ke folder yang dipilih.');
  } catch (e) {
    await ctx.answerCbQuery('❌ Gagal memindahkan file');
  }
});

// ── Callback: search prompt ───────────────────────────────────────────────────
bot.action('search_prompt', async (ctx) => {
  await ctx.answerCbQuery();
  pendingActions[ctx.from.id] = { action: 'search' };
  await ctx.reply('🔍 Ketik kata kunci yang ingin dicari:');
});

// ── Callback: batal ───────────────────────────────────────────────────────────
bot.action('cancel', async (ctx) => {
  delete pendingActions[ctx.from.id];
  await ctx.answerCbQuery('Dibatalkan');
  await ctx.editMessageText('❌ Aksi dibatalkan.');
});

// ── Handler teks ──────────────────────────────────────────────────────────────
bot.on('text', async (ctx) => {
  const pending = pendingActions[ctx.from.id];
  if (!pending) return;
  const text = ctx.message.text.trim();

  if (pending.action === 'rename') {
    try {
      await renameFile(pending.fileId, text);
      delete pendingActions[ctx.from.id];
      const info = await getFileInfo(pending.fileId);
      const pub = await isFilePublic(pending.fileId);
      await ctx.reply(
        '✅ File berhasil direname!\n\n' +
        `📄 Nama baru: ${info.name}\n` +
        `🔗 Link: ${shareLink(pending.fileId)}`,
        fileMenuButtons(pending.fileId, pub, info.starred)
      );
    } catch (e) {
      await ctx.reply('❌ Gagal rename: ' + e.message);
    }
  } else if (pending.action === 'search') {
    delete pendingActions[ctx.from.id];
    await doSearch(ctx, text);
  } else if (pending.action === 'newfolder') {
    delete pendingActions[ctx.from.id];
    try {
      const folder = await createFolder(text);
      await ctx.reply(
        '✅ Folder berhasil dibuat!\n\n' +
        `🗂️ Nama: ${folder.name}\n` +
        `🔗 Link: https://drive.google.com/drive/folders/${folder.id}`
      );
    } catch (e) {
      await ctx.reply('❌ Gagal membuat folder: ' + e.message);
    }
  }
});

module.exports = bot;
