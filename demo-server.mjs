// Optional loopback-only integration test. Never deploy this server or .env to Pages.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const mime = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  png: 'image/png', ico: 'image/x-icon', svg: 'image/svg+xml', woff2: 'font/woff2'
};
const files = /^(?:(?:index|privacy)\.html|widget\.js|(?:logo[\w-]*|apple-touch-icon|og-[\w-]+|favicon[\w-]*)\.(?:png|ico|svg)|fonts\/[\w.-]+\.woff2)$/;

export function demoServer(env, send = fetch) {
  const active = env.DEMO_SEND_LEADS === '1';
  const token = env.TG_BOT_TOKEN, recipient = env.TG_ADMIN_ID, sheets = env.GOOGLE_SHEETS_URL;
  if (active && (
    (!token && !sheets) || Boolean(sheets) !== Boolean(env.SHEETS_WEBHOOK_SECRET) ||
    (sheets && env.SHEETS_WEBHOOK_SECRET.length < 32) || Boolean(token) !== Boolean(recipient) ||
    (token && (!/^\d+:[A-Za-z0-9_-]+$/.test(token) || !/^-?\d+$/.test(recipient))) ||
    (sheets && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(sheets))
  )) throw new Error('Проверьте настройки тестовой отправки.');

  let nextSend = 0;
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const end = status => res.writeHead(status).end();
    const host = '127.0.0.1:' + req.socket.localPort;
    if (req.headers.host !== host) return end(403);
    if (req.method === 'GET') {
      const file = req.url.split('?')[0].slice(1) || 'index.html';
      if (!files.test(file)) return end(404);
      try {
        let data = await readFile(new URL(file, import.meta.url));
        if (file === 'widget.js') {
          const mode = active ? 'send' : 'offline';
          data = data.toString().replace("const localRelay = '';", "const localRelay = '" + mode + "';");
        }
        res.setHeader('Content-Type', mime[file.split('.').pop()]);
        res.end(data);
      } catch { end(404); }
      return;
    }
    if (!active || req.method !== 'POST' || req.url !== '/api/demo-lead') return end(404);
    if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') return end(403);

    const lead = {};
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) return end(413);
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString());
      for (const k of ['client','car','service','price','slot','phone','tg_username']) {
        const value = input[k] ?? '';
        if (typeof value !== 'string' || value.length > 300) return end(400);
        lead[k] = value.replace(/[\x00-\x1f]/g,' ').trim();
      }
      if (!lead.service || !(lead.phone || lead.tg_username)) return end(400);
    } catch { return end(400); }
    if (Date.now() < nextSend) return end(429);
    nextSend = Date.now() + 15000;

    const post = (url, body) => send(url, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body), redirect:'manual', signal:AbortSignal.timeout(8000)
    });
    try {
      if (sheets) {
        const record = {
          action:'create', id:randomUUID(), created_at:new Date().toISOString(),
          company:'Detailing Lab', ...lead, day:lead.slot, time_slot:lead.slot, status:'Тестовая заявка'
        };
        // Keep spreadsheet formulas and international phone numbers as plain text.
        for (const [k,v] of Object.entries(record)) if (/^[=+@-]/.test(v)) record[k] = "'" + v;
        let response = await post(sheets, {...record, auth:env.SHEETS_WEBHOOK_SECRET});
        const contentRedirect = response.status === 302 &&
          response.headers.get('location')?.startsWith('https://script.googleusercontent.com/');
        if (contentRedirect) {
          response = await send(response.headers.get('location'), {
            method:'GET', redirect:'error', signal:AbortSignal.timeout(8000)
          });
        }
        if (!response.ok || (await response.json()).ok !== true) return end(502);
      }
      if (token) {
        const response = await post('https://api.telegram.org/bot' + token + '/sendMessage', {
          chat_id:recipient, text:['Тестовая заявка', ...Object.values(lead)].filter(Boolean).join('\n'),
          link_preview_options:{is_disabled:true}
        });
        if (!response.ok || !(await response.json()).ok) return end(502);
      }
      end(204);
    } catch { end(502); } // Never log provider URLs, responses or contacts.
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  demoServer(process.env).listen(8787, '127.0.0.1', () => console.log('http://127.0.0.1:8787'));
}
