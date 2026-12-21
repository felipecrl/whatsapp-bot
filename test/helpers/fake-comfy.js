'use strict';
/** O ComfyUI de mentira: no ar, com a GPU livre e a fila vazia. */
const http = require('http');

const GB = 1073741824;
const STATS = {
  system: { os: 'posix', comfyui_version: '1.0', ram_total: 64 * GB, ram_free: 50 * GB },
  devices: [{ name: 'cuda:0 Placa de Teste : native', type: 'cuda', vram_total: 24 * GB, vram_free: 22 * GB }],
};

function createComfy() {
  const comfy = {};
  comfy.server = http.createServer((req, res) => {
    req.resume();
    const body = req.url.startsWith('/system_stats') ? STATS : req.url.startsWith('/queue') ? { queue_running: [], queue_pending: [] } : {};
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  return comfy;
}

module.exports = { createComfy };
