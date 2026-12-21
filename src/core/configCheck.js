'use strict';
/**
 * Confere o .env ao iniciar e avisa no terminal o que está errado, em vez de o bot se comportar
 * estranho em silêncio (ex.: um comando escrito errado no GROUP_COMMANDS bloqueia o comando de
 * verdade sem dizer nada). Problema que impede o bot de funcionar encerra com a explicação.
 */
const config = require('../config');
const { GROUP_COMMAND_DEFS } = require('./permissions');
const { isValidHost } = require('./serverDisk');

function checkUrl(label, value, errors) {
  try {
    const u = new URL(value);
    if (!/^https?:$/.test(u.protocol)) throw new Error('protocolo');
  } catch {
    errors.push(`${label} não é uma URL válida: "${value}" (ex.: http://meu-servidor:8188)`);
  }
}

/** Campos numéricos que viraram NaN (texto no lugar de número no .env). */
function findNaN(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' && Number.isNaN(v)) out.push(prefix + k);
    else if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map) && !(v instanceof Set)) {
      findNaN(v, `${prefix}${k}.`, out);
    }
  }
  return out;
}

function checkConfig() {
  const errors = [];
  const warnings = [];

  checkUrl('AI_BASE_URL', config.ai.baseUrl, errors);
  checkUrl('COMFYUI_BASE_URL', config.comfyui.baseUrl, errors);
  if (!config.ai.model) warnings.push('AI_MODEL vazio: os comandos de IA vão falhar até você definir o modelo.');
  if (!config.ai.apiKey) warnings.push('AI_API_KEY vazio: o llama-swap exige a chave, e os pedidos de IA vão voltar com erro 401.');

  for (const id of config.groups) {
    if (!id.endsWith('@g.us')) warnings.push(`ALLOWED_GROUPS: "${id}" não parece um ID de grupo (termina em @g.us). Use !Grupos para ver os IDs.`);
  }

  const validKeys = new Set(GROUP_COMMAND_DEFS.map(([key]) => key));
  for (const [groupId, cmds] of config.groupCommands) {
    if (!groupId.endsWith('@g.us')) warnings.push(`GROUP_COMMANDS: "${groupId}" não parece um ID de grupo (termina em @g.us).`);
    if (config.groups.length && !config.groups.some((g) => g.toLowerCase() === groupId)) {
      warnings.push(`GROUP_COMMANDS: o grupo ${groupId} não está em ALLOWED_GROUPS, então o bot nem responde lá.`);
    }
    const unknown = [...cmds].filter((c) => c !== 'all' && !validKeys.has(c));
    if (unknown.length) {
      warnings.push(
        `GROUP_COMMANDS (${groupId}): comando(s) desconhecido(s) ${unknown.map((c) => `"${c}"`).join(', ')} — ` +
          `${cmds.has('all') ? 'ignorado(s)' : 'ficam bloqueados'}. Válidos: all, ${[...validKeys].join(', ')}.`
      );
    }
  }

  for (const id of config.adminIds) {
    if (!/^\+?[\d\s-]+(@c\.us|@lid)?$/.test(id)) {
      warnings.push(`ADMIN_IDS: "${id}" não parece um número (ex.: 5511999999999) nem um ID @c.us/@lid.`);
    }
  }

  const byName = new Map();
  for (const [key, value] of Object.entries(config)) {
    if (!/Command$/.test(key) || typeof value !== 'string' || !value) continue;
    if (byName.has(value)) warnings.push(`Dois comandos com o mesmo nome "${value}": ${byName.get(value)} e ${key}. Só o primeiro vai funcionar.`);
    else byName.set(value, key);
  }

  for (const field of findNaN(config)) {
    warnings.push(`Valor numérico inválido no .env para "${field}" (veio texto no lugar de número).`);
  }

  if (config.servidorSsh && !isValidHost(config.servidorSsh)) {
    warnings.push(`SERVIDOR_SSH: "${config.servidorSsh}" não parece um destino de SSH (ex.: usuario@meu-servidor). O painel fica sem o SSD.`);
  }
  return { errors, warnings };
}

/** Mostra os avisos; com erro grave, explica e encerra. */
function assertConfig() {
  const { errors, warnings } = checkConfig();
  for (const w of warnings) console.warn(`⚠️  .env: ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`❌ .env: ${e}`);
    console.error('❌ Corrija o .env e rode o bot de novo.');
    process.exit(1);
  }
}

module.exports = { checkConfig, assertConfig };
