'use strict';
/**
 * Qualquer serviço no formato "compatível com a OpenAI" (Chat Completions): o Gemini, o OpenRouter, a Groq, a
 * DeepSeek, um servidor na rede de casa… Só muda o endereço. Destes, só o OpenRouter busca na internet neste formato.
 */
const { parseArgs } = require('./openai');
const { request } = require('./http');

const OTHER_USE = /embed|rerank|whisper|transcri|moderation|imagen|image|veo-|lyria|audio|realtime|robotics|computer-use|deep-research|native|live|guard|(^|[-_./:])(tts|stt|aqa|ocr|bge|clip)([-_./:\d]|$)/i;

/** Preço por milhão de tokens, quando a lista do serviço traz (a do OpenRouter traz, por token). */
function priceOf(m) {
  const [input, output] = [m.pricing && m.pricing.prompt, m.pricing && m.pricing.completion].map(Number);
  return m.pricing && input >= 0 && output >= 0 ? [input * 1e6, output * 1e6] : null;
}

function writesText(m) {
  const out = m.architecture && m.architecture.output_modalities;
  if (Array.isArray(out)) return out.includes('text') && !out.some((kind) => kind !== 'text');
  return !OTHER_USE.test(m.id);
}

async function listModels({ url, key, signal }) {
  const body = await request(`${url}/models`, { key, signal });
  const data = Array.isArray(body) ? body : body.data;
  return (Array.isArray(data) ? data : [])
    .filter((m) => m && m.id && writesText(m))
    .map((m) => {
      const id = String(m.id).replace(/^models\//, ''); // o Gemini põe esse começo em todos
      return {
        id,
        name: String(m.name || m.display_name || id).replace(/^models\//, ''),
        context: Number(m.context_length || m.context_window || m.max_context_length) || null,
        maxOutput: Number((m.top_provider && m.top_provider.max_completion_tokens) || m.max_completion_tokens) || null,
        created: (Number(m.created) || 0) * 1000,
        price: priceOf(m),
      };
    });
}

/** O texto da resposta: alguns serviços mandam em partes, com o raciocínio numa delas. */
function textOf(content) {
  const text = Array.isArray(content) ? content.filter((p) => p && p.type === 'text').map((p) => p.text).join('') : String(content || '');
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
}

/** O serviço busca na internet? O OpenRouter tem uma busca que serve para qualquer modelo dele. */
const canSearch = ({ url }) => /(^|\.)openrouter\.ai$/.test(new URL(url).hostname);

async function ask({ url, key, model, system, question, tools, search, effort, maxTokens, signal, bare, sendsEffort }) {
  const res = await request(`${url}/chat/completions`, {
    key,
    signal,
    body: {
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: question }],
      ...(bare ? {} : { max_tokens: maxTokens }),
      ...(!bare && sendsEffort ? { reasoning_effort: effort } : {}),
      ...(tools ? { tools: tools.map((t) => ({ type: 'function', function: t })), tool_choice: 'auto' } : {}),
      ...(search ? { tools: [{ type: 'openrouter:web_search', parameters: { max_uses: search } }] } : {}),
    },
  });
  const choice = (res.choices && res.choices[0]) || {};
  const message = choice.message || {};
  const used = ((message.tool_calls || [])[0] || {}).function;
  const args = used && (typeof used.arguments === 'string' ? parseArgs(used.arguments) : used.arguments);
  const { prompt_tokens: input = 0, completion_tokens: output = 0, total_tokens: total = 0, cost, server_tool_use_details: server } = res.usage || {};
  return {
    text: textOf(message.content),
    call: args ? { name: used.name, args } : null,
    stop: message.refusal || /content_filter|safety|prohibited|blocklist/i.test(choice.finish_reason) ? 'refused' : choice.finish_reason === 'length' ? 'cut' : 'ok',
    // há serviço que conta o raciocínio só no total, mas ele também é cobrado
    usage: { in: input, out: Math.max(output, total - input) },
    cost: typeof cost === 'number' && cost >= 0 ? cost : null, // o OpenRouter diz quanto cobrou, com as buscas
    searches: (server && server.web_search_requests) || 0,
    sources: (message.annotations || []).map((a) => (a.url_citation || a).url).filter(Boolean),
  };
}

module.exports = { ask, listModels, canSearch };
