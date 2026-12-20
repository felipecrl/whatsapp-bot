'use strict';
/**
 * 📋 Tabela de comandos: cada módulo de commands/ exporta os seus ({ name, match, run }) e aqui
 * fica a ordem em que são testados (igual à do antigo roteador do bot.js). Para criar um comando:
 * escreva a entrada no módulo do assunto, acrescente o nome em ORDER e a chave em
 * GROUP_COMMAND_DEFS (core/permissions.js) se ele puder ser bloqueado por grupo.
 */
const config = require('../config');
const { GROUP_COMMAND_DEFS, groupAllowedKeys } = require('../core/permissions');
const tasks = require('../core/tasks');
const { chatId, replyWithMention } = require('../core/whatsapp');

const ORDER = [
  'help',
  'grupos',
  'resumo',
  'meta',
  'arma',
  'diff',
  'top10',
  'quemdisse',
  'clima',
  'mega',
  'dolar',
  'zoa',
  'seg10',
  'quiz',
  'votacao',
  'vote',
  'impostor',
  'duelo',
  'meme',
  'figurinha',
  'musica',
  'video',
  'fun',
  'pesquisa',
];

const byName = new Map();
for (const mod of [require('./info'), require('./warzone'), require('./ranking'), require('./text'), require('./games'), require('./media')]) {
  for (const cmd of mod.commands) byName.set(cmd.name, cmd);
}
const COMMANDS = ORDER.map((name) => {
  const cmd = byName.get(name);
  if (!cmd) throw new Error(`comando "${name}" está em ORDER mas nenhum módulo o exporta`);
  return cmd;
});
for (const name of byName.keys()) {
  if (!ORDER.includes(name)) throw new Error(`comando "${name}" não está em ORDER (commands/index.js)`);
}

/** Comando que não casou com nenhum: se parece tentativa de usar o bot, explica em vez de calar. */
async function handleUnknown(ctx) {
  const { msg, lower, userName, chatName } = ctx;
  // ===== Comando desconhecido — não deixa ninguém no escuro =====
  // Chegou aqui = não casou com NENHUM comando conhecido (nem !pesquisa).
  // Se começa com "!" + palavra (3+ letras), alguém provavelmente tentou
  // usar o bot: a gente explica em vez de calar.
  // (palavras curtas tipo "!ar" não disparam — evita false positive)
  const unknownCmd = /^!([a-z0-9_]{3,})(\s|$)/.exec(lower);
  if (unknownCmd) {
    const cmd = unknownCmd[0].trim();
    console.log(`🤖 [${chatName}] ${userName}: comando desconhecido "${cmd}"`);
    const hereLabels = GROUP_COMMAND_DEFS.filter(([k]) => groupAllowedKeys(chatId(msg)).has(k)).map(([, l]) => l);
    const lines = [
      `Hmmm, ${cmd}... isso eu não conheço 🤔`,
      `Meus comandos aqui: ${hereLabels.join(', ')}`,
      `Manda ${config.helpCommand} que eu te explico tudinho 😉`,
    ];
    await replyWithMention(msg, lines.join('\n'));
    return;
  }
  if (config.verbose) console.log('📩 ignorada: não é comando do bot');
  return;
}

/** Roda o primeiro comando que casar com a mensagem. ctx = { msg, text, lower, chat, isGroup, userName, chatName }. */
async function dispatch(ctx) {
  for (const cmd of COMMANDS) {
    if (!cmd.match(ctx.lower, ctx.text)) continue;
    // registro para o painel: o comando como foi digitado, quem pediu e onde
    const [word, ...rest] = ctx.text.split(/\s+/);
    const info = { command: word, args: rest.join(' '), user: ctx.userName, chat: ctx.chatName };
    return tasks.track(info, () => cmd.run(ctx));
  }
  return handleUnknown(ctx);
}

module.exports = { dispatch };
