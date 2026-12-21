'use strict';
/**
 * Os modelos GPT, pela Responses API: é a que aceita ferramentas e raciocínio em todos eles. `store: false`
 * pede que a OpenAI não guarde a conversa (por padrão, guarda por 30 dias).
 */
const { cloudError, shorten } = require('./errors');
const { request } = require('./http');

const URL = (process.env.OPENAI_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');

// a lista da conta traz de tudo: voz, imagem, busca, versões por data de um modelo que já está na lista
const TEXT_MODEL = /^(gpt-\d|o\d|chatgpt-)/i;
const OTHER_USE = /audio|realtime|transcribe|tts|image|search|embed|moderation|instruct|codex|computer|deep-research|live|voice/i;
const DATED = /-(\d{4}-\d{2}-\d{2}|\d{4})$/;

async function listModels({ key, signal }) {
  const { data } = await request(`${URL}/models`, { key, signal });
  const all = (Array.isArray(data) ? data : []).filter((m) => m && TEXT_MODEL.test(m.id) && !OTHER_USE.test(m.id));
  const ids = new Set(all.map((m) => m.id));
  return all
    .filter((m) => !(DATED.test(m.id) && ids.has(m.id.replace(DATED, ''))))
    .map((m) => ({ id: m.id, name: m.id, created: (Number(m.created) || 0) * 1000 }));
}

function parseArgs(text) {
  try {
    const args = JSON.parse(text || '{}');
    return args && typeof args === 'object' && !Array.isArray(args) ? args : null;
  } catch {
    return null; // a IA escreveu os campos errado
  }
}

// a busca que a própria OpenAI faz
const SEARCH_TOOL = { type: 'web_search', user_location: { type: 'approximate', country: 'BR', timezone: 'America/Sao_Paulo' } };

async function ask({ key, model, system, question, tools, search, effort, maxTokens, signal, bare }) {
  const res = await request(`${URL}/responses`, {
    key,
    signal,
    body: {
      model,
      instructions: system,
      input: question,
      store: false,
      ...(bare ? {} : { max_output_tokens: maxTokens, reasoning: { effort } }),
      ...(tools ? { tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })), tool_choice: 'auto' } : {}),
      ...(search ? { tools: [SEARCH_TOOL], max_tool_calls: search * 2 } : {}),
    },
  });
  if (res.status === 'failed') throw cloudError(/server_error/.test(res.error && res.error.code) ? 'down' : 'params', shorten(res.error && res.error.message, key));
  const output = Array.isArray(res.output) ? res.output : [];
  const messages = output.filter((o) => o.type === 'message');
  // com busca, o que vem antes da última mensagem é o modelo contando o que vai fazer
  const parts = (search ? messages.slice(-1) : messages).flatMap((o) => o.content || []);
  const used = output.find((o) => o.type === 'function_call');
  const args = used && parseArgs(used.arguments);
  const reason = res.status === 'incomplete' && res.incomplete_details && res.incomplete_details.reason;
  return {
    text: parts.filter((p) => p.type === 'output_text').map((p) => p.text).join('').trim(),
    call: args ? { name: used.name, args } : null,
    stop: reason === 'content_filter' || parts.some((p) => p.type === 'refusal') ? 'refused' : reason ? 'cut' : 'ok',
    usage: { in: (res.usage && res.usage.input_tokens) || 0, out: (res.usage && res.usage.output_tokens) || 0 },
    // abrir uma página achada (open_page) conta no max_tool_calls, mas não é cobrada como busca
    searches: output.filter((o) => o.type === 'web_search_call' && o.status !== 'failed' && (!o.action || o.action.type === 'search')).length,
    sources: parts.flatMap((p) => p.annotations || []).filter((a) => a.type === 'url_citation').map((a) => a.url),
  };
}

module.exports = { ask, listModels, parseArgs, canSearch: () => true };
