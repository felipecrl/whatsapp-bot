'use strict';
/** Cota diária por pessoa: reserva ao aceitar o pedido, desconta quando dá certo, devolve quando falha. */

const path = require('path');
const config = require('../config');
const RateLimiter = require('../rateLimiter');
const tasks = require('./tasks');
const { isAdmin, replyWithMention, senderId } = require('./whatsapp');

const rateLimiter = new RateLimiter(
  path.join(__dirname, '..', '..', 'data', 'rate-limits.json'), // data/ na raiz do projeto
  () => config.rateLimit.maxPerDay // lida na hora: o painel muda a cota com o bot rodando
);

// ===== Cota =====
// Dono do bot / ADMIN_IDS têm uso ilimitado em todos os comandos.
// A cota é RESERVADA quando o pedido é aceito (antes da fila) e só vira uso quando dá certo
// (consumeQuota); se falhar, a reserva é devolvida quando o handler termina. Sem a reserva,
// quem tinha 1 uso sobrando conseguia enfileirar 5 vídeos hq (todos passavam na checagem).
const pendingQuota = new Map(); // senderId → pedidos reservados (na fila / gerando)

function changePending(sender, delta) {
  const n = (pendingQuota.get(sender) || 0) + delta;
  if (n > 0) pendingQuota.set(sender, n);
  else pendingQuota.delete(sender);
}

function hasQuota(msg) {
  if (isAdmin(msg)) return true;
  if (msg._quotaReserved > 0) return true; // o mesmo pedido checando de novo
  const sender = senderId(msg);
  const pending = pendingQuota.get(sender) || 0;
  if (pending >= config.rateLimit.maxPendingPerPerson) {
    msg._quotaBlockedByPending = true;
    return false;
  }
  if (rateLimiter.remaining(sender) - pending <= 0) return false;
  changePending(sender, 1);
  msg._quotaReserved = 1;
  return true;
}

function consumeQuota(msg) {
  if (isAdmin(msg)) return;
  const sender = senderId(msg);
  rateLimiter.consume(sender);
  if (msg._quotaReserved > 0) {
    msg._quotaReserved -= 1;
    changePending(sender, -1);
  }
}

/** Fim do handler da mensagem: devolve a reserva que não virou uso (pedido falhou/desistiu). */
function releaseQuota(msg) {
  if (msg._quotaReserved > 0) {
    changePending(senderId(msg), -msg._quotaReserved);
    msg._quotaReserved = 0;
  }
}

function quotaStatusText(msg) {
  return isAdmin(msg) ? 'ilimitada (admin)' : `${rateLimiter.remaining(senderId(msg))} restantes hoje`;
}

/** Mensagem quando a cota diária acaba (seca e debochada). */
function quotaExceededMessage(userName, msg = null) {
  if (msg && msg._quotaBlockedByPending) {
    return (
      `⏳ ${userName}, teu pedido anterior ainda está na fila. ` +
      `Espera ele sair antes de pedir outro — a GPU é uma só pro grupo todo.`
    );
  }
  const base =
    `🚫 ${userName}, torrou suas ${config.rateLimit.maxPerDay} consultas do dia.\n` +
    `Vai fazer alguma coisa útil até meia-noite.`;
  if (config.pixKey) {
    return `${base}\n\nQuer mais? Faz o PIX: ${config.pixKey}`;
  }
  return base;
}

/**
 * Sem cota (ou com pedido ainda na fila)? Avisa quem pediu e devolve true; senão reserva a cota.
 * Uso: if (await refuseNoQuota(msg, userName)) return;
 */
async function refuseNoQuota(msg, userName) {
  if (hasQuota(msg)) return false;
  tasks.refuse(msg._quotaBlockedByPending ? 'pedido anterior ainda na fila' : 'sem cota hoje');
  await replyWithMention(msg, quotaExceededMessage(userName, msg));
  return true;
}

/** Pedidos de uma pessoa reservados agora (na fila ou gerando), para o painel. */
function pendingFor(sender) {
  return pendingQuota.get(sender) || 0;
}

module.exports = { refuseNoQuota, consumeQuota, pendingFor, quotaStatusText, rateLimiter, releaseQuota };
