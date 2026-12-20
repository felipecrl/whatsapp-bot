'use strict';
/**
 * 🧭 Cache curto de DNS para o processo do bot (carregado no início do index.js).
 *
 * No Mac, com o DNS do Tailscale (MagicDNS), duas consultas simultâneas do mesmo nome fazem a
 * segunda esperar 5 s (o tempo de espera do resolvedor). O bot e o painel falam com o mesmo
 * servidor (llama-swap e ComfyUI), às vezes ao mesmo tempo: sem isto, um pedido qualquer
 * ganhava 5 s de atraso. Aqui consultas iguais em andamento viram uma só, e o resultado vale
 * por 30 s. IPs e localhost passam direto.
 */
const dns = require('dns');
const net = require('net');

const TTL_MS = 30000;
const original = dns.lookup;
const cache = new Map(); // chave → { at, args }
const inflight = new Map(); // chave → [callbacks]

function cachedLookup(hostname, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  if (!hostname || net.isIP(hostname) || hostname === 'localhost' || typeof callback !== 'function') {
    return original.call(dns, hostname, options, callback);
  }
  const opts = typeof options === 'number' ? { family: options } : { ...(options || {}) };
  const key = JSON.stringify([hostname, opts.family || 0, !!opts.all, opts.hints || 0, opts.order || opts.verbatim || null]);

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) {
    process.nextTick(() => callback(null, ...hit.args));
    return undefined;
  }
  const waiting = inflight.get(key);
  if (waiting) {
    waiting.push(callback);
    return undefined;
  }
  inflight.set(key, [callback]);
  original.call(dns, hostname, opts, (err, ...args) => {
    const callbacks = inflight.get(key) || [];
    inflight.delete(key);
    if (!err) cache.set(key, { at: Date.now(), args });
    for (const cb of callbacks) cb(err, ...args);
  });
  return undefined;
}

/** Liga o cache (uma vez). */
function install() {
  if (dns.lookup !== cachedLookup) dns.lookup = cachedLookup;
}

module.exports = { install };
