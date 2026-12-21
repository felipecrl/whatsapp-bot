'use strict';
/** Quais comandos cada grupo pode usar (GROUP_COMMANDS) e a resposta de "não liberado aqui". */

const config = require('../config');
const settings = require('./settings');
const tasks = require('./tasks');
const { chatId, replyWithMention } = require('./whatsapp');

// ===== Permissões de comandos por grupo (GROUP_COMMANDS no .env) =====
// key → label do comando (para a mensagem "o que rola aqui"). O nome de cada comando pode mudar
// pelo painel: a lista é refeita no lugar (quem importou continua com a mesma referência).
const GROUP_COMMAND_DEFS = [];
function buildDefs() {
  return [
    ['pesquisa', `${config.command} <pergunta>`],
    ['resumo', config.resumoCommand],
    ['meta', config.metaCommand],
    ['arma', `${config.armaCommand} <nome> [jogo]`],
    ['diff', `${config.diffCommand} [jogo]`],
    ['quemdisse', `${config.quemDisseCommand} <texto>`],
    ['top10', config.top10Command],
    ['clima', `${config.climaCommand} <cidade>`],
    ['mega', config.megaCommand],
    ['dolar', config.dolarCommand],
    ['zoa', `${config.zoaCommand} @pessoa`],
    ['seg10', config.seg10Command],
    ['quiz', `${config.quizCommand} [tema]`],
    ['votacao', `${config.votacaoCommand} <tema>`],
    ['impostor', config.impostorCommand],
    ['duelo', `${config.dueloCommand} @lutador1 @lutador2`],
    ['meme', `${config.memeCommand} <tema>`],
    ['figurinha', `${config.figurinhaCommand} [texto]`],
    ['musica', `${config.musicaCommand} [estilo] [tema]`],
    ['video', `${config.videoCommand} <cena>`],
    ['traduza', `${config.traduzaCommand} <texto>`],
    ['melhora', `${config.melhoraCommand} <texto>`],
    ['decisao', `${config.decisaoCommand} [opções]`],
    ['piada', `${config.piadaCommand} [tema]`],
    ['horoscopo', `${config.horoscopoCommand} [signo]`],
    ['receita', `${config.receitaCommand} [ingrediente]`],
    ['drink', `${config.drinkCommand} [ingrediente]`],
  ];
}
function refreshDefs() {
  GROUP_COMMAND_DEFS.splice(0, GROUP_COMMAND_DEFS.length, ...buildDefs());
}
refreshDefs();
settings.onChange((key) => {
  if (/COMMAND$/.test(key)) refreshDefs();
});

/** Comandos liberados num grupo. Grupo não configurado → todos liberados. */
function groupAllowedKeys(chatId) {
  const configured = config.groupCommands.get(String(chatId).toLowerCase());
  if (!configured) return new Set(GROUP_COMMAND_DEFS.map(([key]) => key));
  const keys = new Set();
  for (const [key] of GROUP_COMMAND_DEFS) {
    if (configured.has(key) || configured.has('all')) keys.add(key);
  }
  return keys;
}

function commandAllowed(msg, key) {
  return groupAllowedKeys(chatId(msg)).has(key);
}

/** Resposta amigável quando o comando não é liberado no grupo */
function blockedCommandMessage(msg, userName, cmdLabel) {
  const keys = groupAllowedKeys(chatId(msg));
  const labels = GROUP_COMMAND_DEFS.filter(([key]) => keys.has(key)).map(([, label]) => label);
  const here = labels.length ? `aqui só rola: ${labels.join(', ')} 🙈` : 'aqui meu chefe bloqueou até isso 🧘‍♂️';
  return [
    `🚫 ${userName}, ${cmdLabel} não é liberado nesse grupo... ${here}`,
    `Manda ${config.helpCommand} que eu te mostro o cardápio completo 😉`,
  ].join('\n');
}

/**
 * Comando bloqueado neste grupo (GROUP_COMMANDS)? Avisa quem pediu e devolve true.
 * Uso nos comandos: if (await refuseBlocked(ctx, 'meme', config.memeCommand)) return;
 */
async function refuseBlocked({ msg, userName, chatName }, key, cmdLabel) {
  if (commandAllowed(msg, key)) return false;
  tasks.refuse('comando bloqueado neste grupo');
  console.log(`🤖 [${chatName}] ${userName}: ${cmdLabel} (não liberado neste grupo)`);
  await replyWithMention(msg, blockedCommandMessage(msg, userName, cmdLabel));
  return true;
}

module.exports = { refuseBlocked, GROUP_COMMAND_DEFS, blockedCommandMessage, commandAllowed, groupAllowedKeys };
