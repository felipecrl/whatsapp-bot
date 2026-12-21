'use strict';
/** A API do Telegram de mentira: recusa o que a de verdade recusaria (HTML quebrado, texto longo demais). */
const http = require('http');
const sharp = require('sharp');

const TOKEN = `123456789:AA${'teste'.repeat(7)}`; // montado aqui para ninguém confundir com um token de verdade
const ME = { id: 777, is_bot: true, first_name: 'Zoeira', username: 'zoeira_bot', can_read_all_group_messages: false };
const PRIVATE_BLOCKED = '901'; // esta pessoa nunca mandou /start: o bot não pode falar com ela no privado

function isBrokenHtml(html) {
  const open = [];
  for (const [, closing, tag] of html.matchAll(/<(\/?)(\w+)[^>]*>/g)) {
    if (!closing) open.push(tag);
    else if (open.pop() !== tag) return true;
  }
  return open.length > 0 || /<(?!\/?(b|i|a|pre|code)\b)/.test(html);
}

async function readParams(req, buffer) {
  const type = req.headers['content-type'] || '';
  if (!type.startsWith('multipart/')) return JSON.parse(buffer.toString() || '{}');
  const params = {};
  const form = await new Response(buffer, { headers: { 'content-type': type } }).formData();
  for (const [key, value] of form) {
    if (typeof value === 'string') params[key] = value;
    else {
      const head = Buffer.from(await value.arrayBuffer()).subarray(0, 12).toString('latin1');
      params[key] = { name: value.name, type: value.type, size: value.size, head };
    }
  }
  return params;
}

function createTelegram() {
  const photo = sharp({ create: { width: 300, height: 200, channels: 3, background: '#c33' } }).jpeg().toBuffer();
  const updates = [];
  let waiting = [];
  let updateId = 1;
  let messageId = 100;
  const api = {
    mode: 'ok', // ok | 401 | 409 | down
    drop: 0, // quantas consultas derrubar
    limit429: 0, // quantos envios responder com "devagar"
    sent: [], // o que o bot mandou
    polls: [], // o timeout de cada consulta
    push(update) {
      updates.push({ update_id: updateId++, ...update });
      waiting.splice(0).forEach((wake) => wake());
    },
    message(from, chat, text, extra = {}) {
      const message = { message_id: ++messageId, date: Math.floor(Date.now() / 1000), from, chat, ...(text == null ? {} : { text }), ...extra };
      api.push({ message });
      return message;
    },
  };

  async function handle(method, params) {
    const ok = (result) => [200, { ok: true, result }];
    const fail = (code, description, extra) => [code, { ok: false, error_code: code, description, ...extra }];
    switch (method) {
      case 'getMe': return ok(ME);
      case 'getFile': return ok({ file_path: 'photos/x.jpg' });
      case 'getChatMemberCount': return ok(12);
      case 'sendChatAction': return ok(true);
      case 'getUpdates': {
        if (api.mode === '409') return fail(409, 'Conflict: terminated by other getUpdates request');
        while (params.offset && updates.length && updates[0].update_id < params.offset) updates.shift();
        api.polls.push(params.timeout);
        if (!updates.length && params.timeout !== 0) {
          await Promise.race([new Promise((wake) => waiting.push(wake)), new Promise((wake) => setTimeout(wake, 1500))]);
        }
        return ok(updates.slice());
      }
      default:
    }
    if (api.limit429 > 0) {
      api.limit429--;
      return fail(429, 'Too Many Requests', { parameters: { retry_after: 1 } });
    }
    const written = String(params.text || params.caption || '');
    const plain = written.replace(/<[^>]+>/g, '');
    if (params.parse_mode === 'HTML' && isBrokenHtml(written)) {
      api.sent.push({ method: 'REJEITADO', ...params });
      return fail(400, "Bad Request: can't parse entities");
    }
    if (method === 'sendMessage' && (!plain.trim() || plain.length > 4096)) return fail(400, 'Bad Request: message is too long/empty');
    if (params.caption && plain.length > 1024) return fail(400, 'Bad Request: message caption is too long');
    if (String(params.chat_id) === PRIVATE_BLOCKED) return fail(403, "Forbidden: bot can't initiate conversation with a user");
    api.sent.push({ method, ...params });
    return ok({ message_id: ++messageId });
  }

  api.server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.url === `/file/bot${TOKEN}/photos/x.jpg`) return res.end(await photo);
    if (api.mode === 'down') return req.socket.destroy();
    const [, method] = /^\/bot[^/]+\/(\w+)$/.exec(req.url) || [];
    if (api.drop && method === 'getUpdates') {
      api.drop--;
      return req.socket.destroy();
    }
    const [status, body] = !method
      ? [404, { ok: false, error_code: 404, description: 'Not Found' }]
      : api.mode === '401'
        ? [401, { ok: false, error_code: 401, description: 'Unauthorized' }]
        : await handle(method, await readParams(req, Buffer.concat(chunks)));
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  });
  return api;
}

module.exports = { ME, TOKEN, createTelegram };
