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

/** Uma pergunta. Devolve { text, call, stop, usage } (ver core/aiServices.js). */
function ask({ key, model, info, system, question, tools, effort, maxTokens, signal, timeoutMs, bare }) {
  return call(key, async (client) => {
    const useEffort = !bare && effort && info && info.efforts && info.efforts.includes(effort);
    const message = await client.messages.create(
      {
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: question }],
        ...(useEffort ? { output_config: { effort } } : {}),
        ...(tools ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })), tool_choice: { type: 'auto' } } : {}),
      },
      { signal, timeout: timeoutMs }
    );
    const used = message.content.find((b) => b.type === 'tool_use');
    return {
      text: message.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(),
      call: used && message.stop_reason === 'tool_use' ? { name: used.name, args: used.input } : null,
      stop: message.stop_reason === 'refusal' ? 'refused' : message.stop_reason === 'max_tokens' ? 'cut' : 'ok',
      usage: { in: message.usage.input_tokens, out: message.usage.output_tokens },
    };
  });
}

module.exports = { ask, listModels };
