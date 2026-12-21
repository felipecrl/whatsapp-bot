'use strict';
/** A senha do painel (PAINEL_SENHA) e a sessão no cookie. Sem senha, todo mundo do próprio Mac entra. */
const crypto = require('crypto');

const config = require('../config');
const pkg = require('../../package.json');
const { readCookies, send } = require('./http');

const COOKIE = 'painel_sessao';
const loginFails = new Map(); // ip → { count, first, until }

function sessionToken(password) {
  return crypto.createHmac('sha256', password).update('painel-sessao-v1').digest('hex');
}

function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function loggedIn(req) {
  if (!config.painel.password) return true;
  const token = readCookies(req)[COOKIE];
  return !!token && sameSecret(token, sessionToken(config.painel.password));
}

function login({ req, res, body }) {
  const ip = req.socket.remoteAddress || '?';
  const now = Date.now();
  let fail = loginFails.get(ip);
  if (fail && fail.until > now) return send(res, 429, { error: 'muitas tentativas; espere um minuto' });
  // bloqueio vencido ou tentativas antigas (10 min): recomeça a contagem
  if (!fail || (fail.until && fail.until <= now) || now - fail.first > 10 * 60 * 1000) fail = { count: 0, first: now, until: 0 };
  if (!config.painel.password || !sameSecret(body.password || '', config.painel.password)) {
    fail.count += 1;
    if (fail.count >= 5) fail.until = now + 60000; // 5 erradas seguidas: 1 minuto sem tentar
    loginFails.set(ip, fail);
    console.warn(`🔒 Painel: senha errada (de ${ip})`);
    return send(res, 401, { error: 'senha errada' });
  }
  loginFails.delete(ip);
  const cookie = `${COOKIE}=${sessionToken(config.painel.password)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}`;
  return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie });
}

function logout({ res }) {
  send(res, 200, { ok: true }, undefined, { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
}

/** As únicas rotas que respondem antes de entrar. */
const routes = {
  'GET /api/sessao': ({ req }) => ({ passwordRequired: !!config.painel.password, loggedIn: loggedIn(req), version: pkg.version }),
  'POST /api/login': login,
  'POST /api/sair': logout,
};

module.exports = { loggedIn, routes };
