'use strict';
/** Os modelos Claude, pela biblioteca oficial da Anthropic (@anthropic-ai/sdk). */
const { cloudError, shorten } = require('./errors');

const URL = (process.env.ANTHROPIC_URL || 'https://api.anthropic.com').replace(/\/+$/, '');

/** Carregada só no uso: sem o `npm install` depois de atualizar, o bot liga do mesmo jeito e explica aqui. */
function library() {
  try {
    return require('@anthropic-ai/sdk');
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err;
    throw cloudError('params', 'falta instalar a biblioteca da Anthropic: rode npm install na pasta do bot e reinicie');
  }
}

// authToken e baseURL vão sempre: sem eles, a biblioteca usaria os do ambiente do Mac, que são de outros programas
const open = (Anthropic, key) => new Anthropic({ apiKey: key, authToken: null, baseURL: URL });

function translate(Anthropic, err, key) {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return cloudError('key');
  // o limite de gasto da conta chega como 429, igual ao de pedidos por minuto
  if (err instanceof Anthropic.PaymentRequiredError || /spend_limit_reached$/.test(err.errorCode)) return cloudError('credits');
  if (err instanceof Anthropic.NotFoundError) return cloudError('model');
  if (err instanceof Anthropic.RateLimitError) return cloudError('busy');
  if (err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.APIUserAbortError) return cloudError('down', 'sem resposta');
  if (err instanceof Anthropic.InternalServerError) return cloudError('down', `erro ${err.status}`);
  if (err instanceof Anthropic.APIError) return cloudError('params', shorten(err.apiMessage || err.message, key));
  return err;
}

async function call(key, action) {
  const Anthropic = library();
  try {
    return await action(open(Anthropic, key));
  } catch (err) {
    throw translate(Anthropic, err, key);
  }
}

/** Os modelos da conta: [{ id, name, context, maxOutput, efforts, created }]. */
function listModels({ key, timeoutMs }) {
  return call(key, async (client) => {
    const models = [];
    for await (const m of client.models.list({}, { timeout: timeoutMs, maxRetries: 1 })) {
      if (m.lifecycle === 'retired') continue;
      const effort = m.capabilities && m.capabilities.effort;
      models.push({
        id: m.id,
        name: m.display_name || m.id,
        context: m.max_input_tokens || null,
        maxOutput: m.max_tokens || null,
        efforts: effort && effort.supported ? ['low', 'medium', 'high'].filter((level) => effort[level] && effort[level].supported) : [],
        created: Date.parse(m.created_at) || 0,
      });
    }
    return models;
  });
}

// A busca que a própria Anthropic faz. 'direct': sem a filtragem por código, que nem todo modelo tem
const SEARCH_TOOL = {
  type: 'web_search_20260318', name: 'web_search', allowed_callers: ['direct'],
  user_location: { type: 'approximate', country: 'BR', timezone: 'America/Sao_Paulo' },
};
const MAX_PAUSES = 3;

/** Uma pergunta. Devolve { text, call, stop, usage, searches, sources } (ver core/aiServices.js). */
function ask({ key, model, info, system, question, tools, search, effort, maxTokens, signal, timeoutMs, bare }) {
  return call(key, async (client) => {
    const useEffort = !bare && effort && info && info.efforts && info.efforts.includes(effort);
    const body = {
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: question }],
      ...(useEffort ? { output_config: { effort } } : {}),
      ...(tools ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })), tool_choice: { type: 'auto' } } : {}),
      ...(search ? { tools: [{ ...SEARCH_TOOL, max_uses: search }] } : {}),
    };
    const usage = { in: 0, out: 0 };
    const content = [];
    let searches = 0;
    let message;
    // com muitas buscas, o serviço para no meio e espera receber de volta o que já fez
    for (let pauses = 0; ; pauses++) {
      message = await client.messages.create(body, { signal, timeout: timeoutMs });
      content.push(...message.content);
      usage.in += message.usage.input_tokens;
      usage.out += message.usage.output_tokens;
      searches += (message.usage.server_tool_use && message.usage.server_tool_use.web_search_requests) || 0;
      if (message.stop_reason !== 'pause_turn' || pauses === MAX_PAUSES) break;
      body.messages = [...body.messages, { role: 'assistant', content: message.content }];
    }
    const used = content.find((b) => b.type === 'tool_use');
    // o que vem antes da última busca é o modelo contando o que vai fazer
    const texts = content.slice(content.findLastIndex((b) => b.type === 'web_search_tool_result') + 1).filter((b) => b.type === 'text');
    return {
      text: texts.map((b) => b.text).join('').trim(),
      call: used && message.stop_reason === 'tool_use' ? { name: used.name, args: used.input } : null,
      stop: message.stop_reason === 'refusal' ? 'refused' : ['max_tokens', 'pause_turn'].includes(message.stop_reason) ? 'cut' : 'ok',
      usage,
      searches,
      sources: texts.flatMap((b) => b.citations || []).map((c) => c.url),
    };
  });
}

module.exports = { ask, listModels, canSearch: () => true };
