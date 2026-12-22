'use strict';
/**
 * O ComfyUI de mentira: no ar, com a GPU livre e a fila vazia.
 *
 * Também faz o papel do ComfyUI pago: comfy.info é a lista de nós (/api/object_info, vazia se ninguém mexer), cada
 * pedido ao /api/prompt fica em comfy.prompts e termina como comfy.finish mandar. E responde, em /comfy-org, como a
 * conta da Comfy (o saldo, que confere a chave).
 */
const http = require('http');

const GB = 1073741824;
const STATS = {
  system: { os: 'posix', comfyui_version: '1.0', ram_total: 64 * GB, ram_free: 50 * GB },
  devices: [{ name: 'cuda:0 Placa de Teste : native', type: 'cuda', vram_total: 24 * GB, vram_free: 22 * GB }],
};
// um PNG de 1 px, um MP4 e um MP3 que passam nas conferências do bot
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC', 'base64');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8192, 2)]);
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4096, 1)]);

/** O que o nó de saída guardou, como o ComfyUI conta no histórico. */
function saved(prompt) {
  const out = prompt['3'] || {};
  if (out.class_type === 'SaveVideo') return { images: [{ filename: 'pago_00001_.mp4', subfolder: 'whatsapp-bot', type: 'output' }], animated: [true] };
  if (/^SaveAudio/.test(out.class_type)) return { audio: [{ filename: 'pago_00001_.mp3', subfolder: 'whatsapp-bot', type: 'output' }] };
  return { images: [{ filename: 'ComfyUI_temp_00001_.png', subfolder: '', type: 'temp' }] };
}

function createComfy() {
  const comfy = {
    info: {},
    prompts: [], // { body, headers }
    uploads: [], // { bytes, headers }
    views: [], // os arquivos baixados (o endereço)
    stops: [], // { path, body }: tirar da fila e interromper
    balanceCalls: [], // { apiKey, authorization }
    balance: { status: 200, body: { amount_cents: 1234.5, currency: 'usd' } },
    refuse: null, // { status, body }: o /api/prompt recusa
    // como o pedido termina: null (fica pronto), { error: 'mensagem' } ou 'rodando' (nunca termina)
    finish: () => null,
  };
  const results = new Map(); // id do pedido → o histórico dele
  const answer = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  comfy.server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const json = () => { try { return JSON.parse(raw.toString()); } catch { return null; } };
      if (url.pathname === '/comfy-org/customers/balance') {
        comfy.balanceCalls.push({ apiKey: req.headers['x-api-key'] || '', authorization: req.headers.authorization || '' });
        return answer(res, comfy.balance.status, comfy.balance.body);
      }
      if (url.pathname === '/api/object_info') return answer(res, 200, comfy.info);
      if (url.pathname === '/api/prompt' && req.method === 'POST') {
        const body = json();
        comfy.prompts.push({ body, headers: req.headers });
        if (comfy.refuse) return answer(res, comfy.refuse.status, comfy.refuse.body);
        const id = body.prompt_id;
        const end = comfy.finish(body.prompt);
        if (end !== 'rodando') {
          results.set(id, end && end.error
            ? { status: { status_str: 'error', completed: false, messages: [['execution_start', {}], ['execution_error', { exception_message: end.error }]] }, outputs: {} }
            : { status: { status_str: 'success', completed: true, messages: [] }, outputs: { 3: saved(body.prompt) } });
        }
        return answer(res, 200, { prompt_id: id, number: comfy.prompts.length, node_errors: {} });
      }
      if (url.pathname.startsWith('/api/history/')) {
        const id = url.pathname.split('/').pop();
        return answer(res, 200, results.has(id) ? { [id]: results.get(id) } : {});
      }
      if (url.pathname === '/api/view') {
        const name = url.searchParams.get('filename') || '';
        comfy.views.push(url.search);
        return answer(res, 200, name.endsWith('.mp4') ? MP4 : name.endsWith('.mp3') ? MP3 : PNG, 'application/octet-stream');
      }
      if (url.pathname === '/upload/image' && req.method === 'POST') {
        comfy.uploads.push({ bytes: raw, headers: req.headers });
        return answer(res, 200, { name: `foto-${comfy.uploads.length}.jpg`, subfolder: 'whatsapp-bot', type: 'temp' });
      }
      if ((url.pathname === '/api/queue' || url.pathname === '/api/interrupt') && req.method === 'POST') {
        comfy.stops.push({ path: url.pathname, body: json() });
        return answer(res, 200, {});
      }
      const body = url.pathname.startsWith('/system_stats') ? STATS : url.pathname.startsWith('/queue') ? { queue_running: [], queue_pending: [] } : {};
      return answer(res, 200, body);
    });
  });
  return comfy;
}

module.exports = { createComfy };
