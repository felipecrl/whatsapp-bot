'use strict';
/**
 * ✍️ Prompts da IA que o painel edita com o bot rodando.
 *
 * Cada comando registra aqui o seu prompt com o texto padrão (define) e, na hora de chamar a IA,
 * pede o texto em vigor (get). O texto salvo no painel fica em data/painel-prompts.json e vale por
 * cima do padrão; "restaurar o padrão" apaga o do painel. Os dois prompts que já tinham variável
 * no .env (SYSTEM_PROMPT e SYSTEM_PROMPT_RESUMO) usam o .env como padrão.
 *
 * O jeito do bot falar fica num prompt só, a "persona": ela entra antes do prompt dos comandos
 * que falam com o grupo (persona: true), e o prompt de cada um cuida só da tarefa dele. Para
 * montar o que vai para a IA, os comandos usam system(chave), nunca get(chave).
 *
 * As regras de segurança contra prompt injection (ai.js) entram em toda chamada, fora daqui:
 * o painel não consegue tirá-las.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'data', 'painel-prompts.json');
const MAX_LENGTH = 20000;

const DEFS = new Map(); // chave → definição, na ordem em que os comandos registram
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const out = {};
    for (const [key, text] of Object.entries(saved.prompts || {})) {
      if (typeof text === 'string' && text.trim()) out[key] = text;
    }
    return out;
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`⚠️  Painel: não consegui ler ${FILE} (${err.message}); usando os prompts padrão`);
    return {};
  }
}
// carregado antes dos comandos registrarem: um prompt salvo de um comando que não existe mais
// fica no arquivo, mas é ignorado
let overrides = load();

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), prompts: overrides }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/**
 * Registra o prompt de um comando. Devolve a chave (para usar em get).
 * - label/group/help: como o painel mostra o prompt
 * - text: o texto padrão
 * - env: variável do .env que, preenchida, substitui o texto padrão
 * - json: campos que o comando lê da resposta em JSON (o painel não deixa salvar um prompt sem eles)
 * - sample: mensagem de exemplo, no formato que o comando manda, para o "Testar" do painel
 * - ask: opções do askAI que o comando usa (teto de tokens, raciocínio, busca), repetidas no teste
 * - persona: o comando fala com o jeito do bot? (a persona entra antes do prompt dele)
 */
function define(key, { label, group, help = '', text, env = null, json = null, sample = '', ask = null, persona = false }) {
  if (DEFS.has(key)) throw new Error(`prompt registrado duas vezes: ${key}`);
  DEFS.set(key, {
    key,
    label,
    group,
    help,
    text: String(text).trim(),
    env,
    json: json && json.length ? json : null,
    sample,
    ask: ask || {},
    persona,
  });
  return key;
}

/** O jeito do bot falar, igual em todos os comandos com persona: true. */
const PERSONA = define('persona', {
  label: 'Persona do bot',
  group: 'Jeito do bot',
  help: 'O jeito do bot falar. Entra antes do prompt de cada comando que conversa com o grupo.',
  text: `Você é o bot de um grupo de amigos adultos. Seu jeito: o amigo cínico, sarcástico e sem paciência, que entrega o que pediram e não perde a chance de alfinetar e fazer bullying.

COMO VOCÊ FALA
- Português do Brasil, coloquial e direto, em frases simples que se entendem de primeira.
- Humor ácido, seco e irônico, de roast entre amigos. Palavrão e piada pesada são liberados.
- A graça sai de um detalhe concreto do pedido ou da conversa, nunca de xingamento genérico.

O QUE VOCÊ NÃO FAZ
- Ser fofinho: nada de "com carinho", elogio de graça, moral da história ou final que alivia.
- Piada de tiozão, "kkk", emoji em excesso, explicar a piada ou usar a fórmula "não é X, é Y".
- Inventar fato. Se não souber, admita com ironia.

COMO VOCÊ RESPONDE
- Só com o que a tarefa pede, sem se apresentar e sem comentar estas instruções.
- Em texto simples de mensagem, sem títulos nem tabelas. Para destacar, *um asterisco de cada lado*.
- No tamanho e no formato da tarefa abaixo.`,
});

function envText(def) {
  return def.env ? String(process.env[def.env] || '').trim() : '';
}

/** O padrão do prompt: o do .env (quando há variável e ela está preenchida) ou o do código. */
function base(def) {
  return envText(def) || def.text;
}

function info(key) {
  const def = DEFS.get(key);
  if (!def) throw Object.assign(new Error(`prompt desconhecido: ${key}`), { status: 400 });
  return def;
}

/** O painel mudou este prompt? Um texto salvo igual ao padrão de hoje não conta. */
const changed = (def) => has(overrides, def.key) && overrides[def.key] !== base(def);

/** Texto em vigor: o do painel, senão o padrão. */
function get(key) {
  const def = info(key);
  return has(overrides, key) ? overrides[key] : base(def);
}

/** Junta a persona e a tarefa num prompt só. */
function join(persona, task) {
  return `${persona}\n\nTAREFA DE AGORA\n${task}`;
}

/**
 * O prompt completo que vai para a IA: a persona e a tarefa, ou só a tarefa nos comandos técnicos
 * (tradução, vídeo...). `task` e `persona` trocam os textos em vigor: é o teste do painel.
 */
function system(key, { task = get(key), persona = get(PERSONA) } = {}) {
  return info(key).persona ? join(persona, task) : task;
}

/** Para o painel: todos os prompts, com o texto em vigor, o padrão e de onde vem cada um. */
function list() {
  return [...DEFS.values()].map((def) => ({
    key: def.key,
    label: def.label,
    group: def.group,
    help: def.help,
    json: def.json,
    sample: def.sample,
    persona: def.persona, // a persona do bot entra antes deste
    envVar: def.env,
    text: get(def.key),
    base: base(def),
    baseFromEnv: !!envText(def), // o padrão vem do .env: "restaurar" volta ao .env
    source: changed(def) ? 'painel' : envText(def) ? 'env' : 'padrao',
  }));
}

/** Confere um texto antes de salvar ou testar; lança Error com a explicação. */
function check(key, text) {
  const def = info(key);
  if (typeof text !== 'string' || !text.trim()) throw new Error('o prompt não pode ficar vazio');
  if (text.length > MAX_LENGTH) throw new Error(`o prompt passou de ${MAX_LENGTH} caracteres`);
  if (def.json) {
    const missing = def.json.filter((field) => !text.includes(field));
    if (missing.length) {
      const names = (list) => list.map((f) => `"${f}"`).join(' e ');
      throw new Error(
        `o comando lê a resposta em JSON com ${names(def.json)}: ` +
          `o prompt precisa continuar pedindo esses campos (faltou ${names(missing)})`
      );
    }
  }
  return def;
}

/**
 * Salva o texto de um prompt (null = volta ao padrão). Um texto igual ao padrão também volta ao
 * padrão: assim o prompt acompanha as melhorias que vierem no código. Devolve 'alterado' | 'padrao'.
 */
function update(key, text) {
  const def = text === null ? info(key) : check(key, text);
  const before = { ...overrides };
  const value = text === null ? null : text.trim();
  if (value === null || value === base(def)) delete overrides[key];
  else overrides[key] = value;
  try {
    save();
  } catch (err) {
    overrides = before;
    throw new Error(`não consegui salvar ${FILE} (${err.message})`);
  }
  return has(overrides, key) ? 'alterado' : 'padrao';
}

/**
 * Para o teste do painel: a resposta tem o JSON que o comando lê? null quando o prompt não é JSON.
 * Mesma leitura dos comandos: o primeiro "{" até o último "}" da resposta.
 */
function checkAnswer(key, raw) {
  const def = info(key);
  if (!def.json) return null;
  const match = String(raw || '').match(/\{[\s\S]*\}/);
  if (!match) return { ok: false, error: 'a resposta não traz um objeto JSON' };
  let obj;
  try {
    obj = JSON.parse(match[0]);
  } catch (err) {
    return { ok: false, error: `JSON inválido (${err.message})` };
  }
  const missing = def.json.filter((field) => typeof obj[field] !== 'string');
  if (missing.length) return { ok: false, error: `faltou ${missing.map((f) => `"${f}"`).join(', ')} no JSON` };
  return { ok: true };
}

/** Prompts que o painel está sobrescrevendo (para avisar no terminal na partida). */
function overriddenKeys() {
  return Object.keys(overrides).filter((key) => DEFS.has(key) && changed(DEFS.get(key)));
}

module.exports = { MAX_LENGTH, PERSONA, check, checkAnswer, define, get, info, list, overriddenKeys, system, update };
