'use strict';
/**
 * Os serviços de IA da internet, de mentira: a Anthropic, a OpenAI, o Gemini e um serviço qualquer no formato
 * da OpenAI, no mesmo servidor. `reply` decide a resposta e `fail` o defeito; `calls` guarda o que o bot mandou.
 */
const http = require('http');

const KEYS = { anthropic: 'ant-SEGREDO-1', openai: 'oai-SEGREDO-2', gemini: 'gem-SEGREDO-3', outro: 'out-SEGREDO-4' };
const effort = (...levels) => ({ supported: true, ...Object.fromEntries(['low', 'medium', 'high', 'max', 'xhigh'].map((l) => [l, { supported: levels.includes(l) }])) });

const MODELS = {
  anthropic: [
    { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-09-01T00:00:00Z', lifecycle: 'active', max_input_tokens: 1000000, max_tokens: 128000, capabilities: { effort: effort('low', 'medium', 'high') } },
    { type: 'model', id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5', created_at: '2025-10-01T00:00:00Z', lifecycle: 'active', max_input_tokens: 200000, max_tokens: 64000, capabilities: { effort: { supported: false } } },
    { type: 'model', id: 'claude-velho', display_name: 'Claude Velho', created_at: '2024-01-01T00:00:00Z', lifecycle: 'retired', max_input_tokens: 1, max_tokens: 1, capabilities: null },
  ],
  openai: ['gpt-6.2-sol', 'gpt-6.2-sol-2026-10-01', 'gpt-5.4-mini', 'gpt-realtime-3', 'gpt-image-3', 'text-embedding-4', 'whisper-1', 'gpt-4o-mini-tts'].map((id, n) => ({ id, object: 'model', created: 1790000000 - n })),
  gemini: ['models/gemini-3.8-flash', 'models/gemini-3.1-pro-preview', 'models/gemini-embedding-2', 'models/imagen-5', 'models/gemini-3.8-flash-tts'].map((id) => ({ id, object: 'model' })),
  outro: [
    { id: 'empresa/modelo-bom', name: 'Modelo <b>Bom</b>', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015' }, architecture: { output_modalities: ['text'] }, top_provider: { max_completion_tokens: 9000 } },
    { id: 'empresa/desenho', name: 'Desenho', pricing: { prompt: '0', completion: '0' }, architecture: { output_modalities: ['image', 'text'] } },
    { id: 'empresa/sem-preco', name: 'Sem preço', architecture: { output_modalities: ['text'] } },
  ],
};

// o erro de cada defeito, como cada serviço escreve o seu: [status, corpo]
const anthropicError = (type, message) => ({ type: 'error', error: { type, message }, request_id: 'req_1' });
const ERRORS = {
  chave: { anthropic: [401, anthropicError('authentication_error', 'invalid x-api-key')], openai: [401, { error: { message: 'Incorrect API key provided: oai-SEGREDO-2', code: 'invalid_api_key' } }], gemini: [400, [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }]], outro: [401, { detail: 'Invalid API Key' }] },
  credito: { anthropic: [402, anthropicError('billing_error', 'no credits')], openai: [429, { error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'credit_balance_exhausted' } }], gemini: [429, { error: { message: 'billing account disabled' } }], outro: [402, { error: { message: 'Insufficient credits' } }] },
  limite: { anthropic: [429, { type: 'error', error: { type: 'rate_limit_error', message: 'limit', details: { error_code: 'enforced_spend_limit_reached' } } }] },
  sobrecarga: { anthropic: [529, anthropicError('overloaded_error', 'overloaded')], openai: [503, 'x'], gemini: [503, '<html>'], outro: [500, {}] },
  pedido: { anthropic: [400, anthropicError('invalid_request_error', 'bad thing ant-SEGREDO-1')], openai: [400, { error: { message: "Unsupported parameter: 'reasoning.effort' oai-SEGREDO-2" } }], gemini: [400, { error: { message: 'bad thing gem-SEGREDO-3' } }], outro: [422, { error: 'bad thing out-SEGREDO-4' }] },
};

/** O serviço e o pedido, pelo endereço. */
const routeOf = (url) => (url.startsWith('/openai/v1') ? ['openai', url.slice(10)] : url.startsWith('/gemini') ? ['gemini', url.slice(7)] : url.startsWith('/outro/v1') ? ['outro', url.slice(9)] : ['anthropic', url.replace('/v1', '')]);

/**
 * A resposta de cada formato. reply: texto, ou { text, call: [nome, dados], stop, sources }, com stop 'cut', 'refused' ou
 * 'pause' (a Anthropic para no meio das buscas). Com sources (endereços), o serviço buscou na internet uma vez.
 */
const FORMATS = {
  anthropic: ({ text, call, stop, sources }) => ({
    id: 'msg_1', type: 'message', role: 'assistant', model: 'x',
    content: [
      { type: 'thinking', thinking: '', signature: 's' },
      ...(sources ? [{ type: 'text', text: 'Vou buscar isso.', citations: null }, { type: 'server_tool_use', id: 'b', name: 'web_search', input: { query: 'x' } }, { type: 'web_search_tool_result', tool_use_id: 'b', content: sources.map((url) => ({ type: 'web_search_result', url, title: 't', encrypted_content: 'e', page_age: null })) }] : []),
      ...(text ? [{ type: 'text', text, citations: sources ? sources.map((url) => ({ type: 'web_search_result_location', url, title: 't', cited_text: 'c', encrypted_index: 'i' })) : null }] : []),
      ...(call ? [{ type: 'tool_use', id: 't', name: call[0], input: call[1] }] : []),
    ],
    stop_reason: stop === 'pause' ? 'pause_turn' : stop === 'cut' ? 'max_tokens' : stop === 'refused' ? 'refusal' : call ? 'tool_use' : 'end_turn', stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 500, server_tool_use: sources ? { web_search_requests: 1, web_fetch_requests: 0 } : null },
  }),
  openai: ({ text, call, stop, sources }) => ({
    id: 'resp_1', object: 'response', status: stop === 'cut' ? 'incomplete' : 'completed', incomplete_details: stop === 'cut' ? { reason: 'max_output_tokens' } : null, error: null,
    output: [
      { type: 'reasoning', summary: [] },
      ...(sources ? [{ type: 'message', content: [{ type: 'output_text', text: 'Vou buscar isso.', annotations: [] }] }, { type: 'web_search_call', status: 'completed', action: { type: 'search', query: 'x' } }, { type: 'web_search_call', status: 'completed', action: { type: 'open_page' } }] : []),
      ...(stop === 'refused' ? [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] : text ? [{ type: 'message', content: [{ type: 'output_text', text, annotations: (sources || []).map((url) => ({ type: 'url_citation', url, title: 't', start_index: 0, end_index: 1 })) }] }] : []), ...(call ? [{ type: 'function_call', name: call[0], arguments: JSON.stringify(call[1]) }] : []),
    ],
    usage: { input_tokens: 1000, output_tokens: 500, output_tokens_details: { reasoning_tokens: 100 } },
  }),
  google: ({ text, stop, sources = [] }) => ({
    candidates: [{ content: { role: 'model', parts: [{ text: 'pensando', thought: true }, ...(text ? [{ text }] : [])] }, finishReason: stop === 'refused' ? 'SAFETY' : 'STOP', groundingMetadata: { webSearchQueries: sources.length ? ['x'] : [], groundingChunks: sources.map((uri) => ({ web: { uri, title: 't' } })) } }],
    usageMetadata: { promptTokenCount: 600, toolUsePromptTokenCount: 400, candidatesTokenCount: 300, thoughtsTokenCount: 200 },
  }),
  chat: ({ text, call, stop }) => ({
    choices: [{ message: { role: 'assistant', content: text || null, ...(call ? { tool_calls: [{ type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] } : {}) }, finish_reason: stop === 'cut' ? 'length' : stop === 'refused' ? 'content_filter' : 'stop' }],
    usage: { prompt_tokens: 1000, completion_tokens: 300, total_tokens: 1500 },
  }),
};

function createCloud() {
  const cloud = {
    calls: [], // { service, path, key, body }, só as perguntas
    lists: 0, // quantas vezes pediram a lista de modelos
    reply: () => 'Resposta da internet',
    fail: null, // (serviço, corpo) → nome em ERRORS, 'queda', ou null
    models: structuredClone(MODELS),
    checksList: true, // a lista de modelos do "outro" confere a chave?
  };
  cloud.server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [service, path] = routeOf(req.url.split('?')[0]);
    const key = req.headers['x-api-key'] || req.headers['x-goog-api-key'] || String(req.headers.authorization || '').replace('Bearer ', '');
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const open = path === '/models' && service === 'outro' && !cloud.checksList;
    if (path === '/models') cloud.lists++;
    if (!open && key !== KEYS[service]) return answer(...ERRORS.chave[service]);
    if (path === '/models') return answer(200, { data: cloud.models[service], has_more: false, first_id: null, last_id: null });
    const body = JSON.parse(Buffer.concat(chunks));
    cloud.calls.push({ service, path, key, body });
    const problem = cloud.fail && cloud.fail(service, body);
    if (problem === 'queda') return req.socket.destroy();
    if (problem) return answer(...ERRORS[problem][service]);
    const reply = await cloud.reply({ service, body, text: questionOf(body), system: systemOf(body) });
    return answer(200, (FORMATS[path.endsWith(':generateContent') ? 'google' : service] || FORMATS.chat)(typeof reply === 'string' ? { text: reply } : reply));
  });
  return cloud;
}

const questionOf = (body) => (body.contents ? body.contents[0].parts[0].text : typeof body.input === 'string' ? body.input : body.messages.findLast((m) => m.role === 'user').content);
const systemOf = (body) => (body.systemInstruction ? body.systemInstruction.parts[0].text : '') || body.system || body.instructions || body.messages[0].content;

/** As variáveis que apontam o bot para estes serviços. */
const cloudEnv = (port) => ({ ANTHROPIC_URL: `http://127.0.0.1:${port}`, OPENAI_URL: `http://127.0.0.1:${port}/openai/v1`, GEMINI_URL: `http://127.0.0.1:${port}/gemini` });

module.exports = { KEYS, cloudEnv, createCloud, questionOf, systemOf };
