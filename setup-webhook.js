#!/usr/bin/env node
// Jalankan sekali setelah deploy: node setup-webhook.js
const https = require('https');

const BOT_TOKEN = process.env.BOT_TOKEN;
const VERCEL_URL = process.env.VERCEL_URL; // contoh: https://nama-project.vercel.app

if (!BOT_TOKEN || !VERCEL_URL) {
  console.error('❌ Set BOT_TOKEN dan VERCEL_URL dulu!\n');
  console.log('Contoh:');
  console.log('BOT_TOKEN=xxx VERCEL_URL=https://xxx.vercel.app node setup-webhook.js\n');
  process.exit(1);
}

const webhookUrl = `${VERCEL_URL}/api/webhook`;
const url = `https://api.telegram.org/bot${BOT_TOKEN}/setWebhook?url=${webhookUrl}`;

https.get(url, (res) => {
  let data = '';
  res.on('data', (chunk) => (data += chunk));
  res.on('end', () => {
    const json = JSON.parse(data);
    if (json.ok) {
      console.log(`✅ Webhook berhasil diset ke: ${webhookUrl}`);
    } else {
      console.error('❌ Gagal set webhook:', json);
    }
  });
}).on('error', (err) => {
  console.error('❌ Error:', err.message);
});
