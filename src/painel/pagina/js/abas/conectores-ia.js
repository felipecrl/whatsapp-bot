/** Aba Conectores, parte de cima: os serviços de IA da internet. O modelo se escolhe na aba Modelos. */
import { $, esc, icon, num, plural, setHTML, usd } from '../base.js';
import { api } from '../api.js';
import { confirmDlg, toast } from '../pecas.js';

let ias = null; // { services, inUse, inUseMedia: { image, music }, spent, limit }
const usesMedia = (id) => Object.values(ias.inUseMedia || {}).includes(id); // o serviço faz a imagem ou a música?
let iaOpen = null; // gaveta aberta: { id, busy, msg, err }
const iaOf = (id) => ias.services.find((s) => s.id === id);

export async function loadServices(quiet) {
  try {
    ias = await api('/api/ia');
    renderServices();
  } catch {
    if (!quiet || !ias) $('ia-card').hidden = true; // a parte de baixo da aba mostra o motivo
  }
}

function servicePill(s) {
  if (!s.connected) return '';
  if (s.last && s.last.error) return '<span class="pill err">com problema</span>';
  return ias.inUse === s.id || usesMedia(s.id) ? '<span class="pill ok">em uso</span>' : '<span class="pill ok">conectado</span>';
}

function renderServices() {
  $('ia-card').hidden = false;
  setHTML($('ia-list'), ias.services.map((s) => `<div class="grp" data-ia="${esc(s.id)}"><span class="cn-ic">${icon('sparkles')}</span>` +
    `<div class="grp-main"><button type="button" class="grp-open" data-act="open"><span class="grp-name"><span>${esc(s.name)}</span>${servicePill(s)}</span></button><div class="grp-sub">${esc(s.help)}</div></div>` +
    `${s.connected ? (s.free ? '' : `<span class="cn-use">${usd(s.usage.cost)} no mês</span>`) : '<span class="link small">Conectar</span>'}${icon('right')}</div>`).join(''));
  const any = ias.services.some((s) => s.connected);
  $('ia-foot').hidden = !any;
  const using = ias.inUse || Object.values(ias.inUseMedia || {}).some(Boolean);
  $('ia-foot').innerHTML = `<span>${using ? `Gasto do mês: ${usd(ias.spent)} de ${usd(ias.limit)} (estimativa).` : 'Conectar não gasta nada.'}</span><a href="#modelos">${using ? 'Trocar o modelo ou o limite' : 'Escolher o modelo'}</a>`;
}

$('ia-list').addEventListener('click', (ev) => { const row = ev.target.closest('[data-ia]'); if (row) openService(row.dataset.ia); });

// ----- Gaveta de um serviço -----
function openService(id, msg = '') {
  iaOpen = { id, busy: false, msg, err: false };
  $('id-body').innerHTML = '';
  renderServiceDlg();
  $('idlg').showModal();
}

const IA_KEY_FROM = { painel: 'Chave salva no painel.', env: 'Usando a chave do .env.' };
const MEDIA_COUNT = [['image', 'de imagem'], ['music', 'de música'], ['video', 'de vídeo']];
// o que sai do bot: o pedido vai para o serviço; no ComfyUI pago, vai para o seu ComfyUI e dele para a empresa do nó
const GOES_TEXT = '<b>O que sai do bot:</b> o que a pessoa escreveu no comando e as instruções dele, sem dizer quem pediu nem de que grupo. O !Resumo, o !Zoa, o !Duelo e o !Musica sem tema mandam também as mensagens de hoje do grupo, com os nomes. Se ele fizer as imagens, vai também a foto do !Meme com foto; se fizer as músicas, a letra; se fizer o vídeo com foto, a foto. A conversa e a foto do !Meme dá para deixar fora na aba Modelos.';
const GOES_MEDIA = '<b>O que sai do bot:</b> o pedido da imagem, da música ou do vídeo, sem dizer quem pediu nem de que grupo. Ele vai para o seu ComfyUI e, de lá, para a empresa do nó escolhido (Kling, Google, OpenAI e outras). Vai também a letra da música e a foto do !Meme com foto ou do vídeo com foto. A foto do !Meme dá para deixar fora na aba Modelos.';
function renderServiceDlg() {
  const s = iaOf(iaOpen.id);
  setHTML($('id-head'), `<span class="cn-ic">${icon('sparkles')}</span><div class="grp-main"><div class="dlg-title" id="id-title">${esc(s.name)}</div><div class="grp-sub">${esc(s.help)}</div></div>`);
  $('id-body').innerHTML =
    (s.connected && s.last && s.last.error ? `<div class="notice err">Na última vez não deu: ${esc(s.last.error)}. ${s.mediaOnly ? 'A IA local fez no lugar.' : 'A IA local respondeu no lugar.'}</div>` : '') +
    (s.connected ? `<div class="ia-next"><span>${s.models === null || s.mediaOnly ? 'Conectado' : plural(s.models, 'modelo disponível', 'modelos disponíveis')}${MEDIA_COUNT.map(([k, what]) => (s.media && s.media[k] ? ` · ${s.media[k]} ${what}` : '')).join('')}</span><a href="#modelos" data-act="models">Escolher na aba Modelos</a></div>` : '') +
    `<div class="${s.connected ? 'dlg-section' : ''}"><label for="id-key"><b>Chave de acesso</b></label>` +
      `<div class="cn-key"><input type="password" id="id-key" autocomplete="off" spellcheck="false" placeholder="${s.key ? 'Cole aqui para trocar' : 'Cole a chave aqui'}"></div>` +
      `<div class="muted small">${s.key ? `${IA_KEY_FROM[s.key]} ${s.key === 'painel' && !s.custom ? '<button type="button" class="link small danger" data-act="forget">Apagar</button>' : ''}` : esc(s.keyOptional ? 'Só se o serviço pedir uma.' : s.keyHelp)} ` +
      `<a href="${esc(s.site)}" target="_blank" rel="noopener noreferrer">${s.custom ? 'Abrir o site' : 'Abrir a página das chaves'}</a></div></div>` +
    `<div class="dlg-section muted small">${s.mediaOnly ? GOES_MEDIA : GOES_TEXT}</div>` +
    (s.connected ? `<div class="dlg-section"><div class="section-label"><span>Uso neste mês: ${plural(s.usage.calls, 'pedido', 'pedidos')}</span><span>${s.free ? 'sem custo' : `${usd(s.usage.cost)} (estimativa)`}</span></div>` +
      `${typeof s.balance === 'number' ? `<div class="section-label"><span>Saldo na conta</span><span>${usd(s.balance)}</span></div>` : ''}</div>` : '') +
    (s.custom ? `<div class="dlg-section cn-end"><button type="button" class="danger" data-act="forget">Remover serviço</button></div>` : '');
  syncServiceDlg();
}

function syncServiceDlg() {
  const { busy, msg, err } = iaOpen;
  $('id-foot').innerHTML = (msg ? `<div class="gd-msg ${err ? 'err' : ''}" role="status">${esc(msg)}</div>` : '') +
    `<span class="grow"></span><button type="button" data-act="close">Fechar</button><button type="button" class="primary" data-act="connect" ${busy || !$('id-key').value.trim() ? 'disabled' : ''}>${busy ? 'Conferindo…' : iaOf(iaOpen.id).connected ? 'Trocar a chave' : 'Conectar'}</button>`;
}

async function connectService() {
  const key = $('id-key').value.trim();
  if (!key || iaOpen.busy) return;
  const mine = iaOpen;
  iaOpen.busy = true; iaOpen.msg = ''; syncServiceDlg();
  let why = '';
  try { ias = await api('/api/ia/conectar', { id: mine.id, key }); } catch (err) { why = err.message; }
  renderServices();
  if (iaOpen !== mine) return why ? toast(`Não conectei: ${why}`, true) : undefined; // fechou no meio
  Object.assign(iaOpen, { busy: false, msg: why ? `Não conectei: ${why}.` : 'Conectado. Agora escolha o modelo na aba Modelos.', err: !!why });
  if (why) syncServiceDlg(); else renderServiceDlg();
}

async function forgetService() {
  const s = iaOf(iaOpen.id);
  const back = (ias.inUse === s.id ? ' O bot volta a responder com a IA local.' : '') + (usesMedia(s.id) ? ' O ComfyUI volta a fazer a imagem, a música e o vídeo.' : '');
  const go = await confirmDlg(s.custom ? { title: `Remover ${s.name}?`, text: `O serviço sai do bot, com a chave dele.${back}`, ok: 'Remover', danger: true }
    : { title: 'Apagar a chave?', text: `O bot deixa de usar esta chave agora. No site do serviço ela continua existindo.${back}`, ok: 'Apagar', danger: true });
  if (!go) return;
  try {
    ias = await api('/api/ia/desconectar', { id: s.id });
    renderServices();
    if (s.custom) { $('idlg').close(); toast(`${s.name} removido.`); } else { iaOpen.msg = 'Chave apagada.'; iaOpen.err = false; renderServiceDlg(); }
  } catch (err) { toast(err.message, true); }
}

$('id-body').addEventListener('input', (ev) => { if (ev.target.id === 'id-key') { iaOpen.msg = ''; syncServiceDlg(); } });
$('id-body').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'id-key') connectService(); });
$('idlg').addEventListener('click', (ev) => {
  if (ev.target === $('idlg')) return $('idlg').close();
  const b = ev.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'close' || b.dataset.act === 'models') $('idlg').close();
  else if (b.dataset.act === 'connect') connectService();
  else if (b.dataset.act === 'forget') forgetService();
});
$('id-close').addEventListener('click', () => $('idlg').close());
$('idlg').addEventListener('close', () => { $('id-body').innerHTML = ''; iaOpen = null; }); // a chave digitada não fica na página

// ----- Adicionar outra IA -----
const OTHER = 'Outro';
const KNOWN = [
  { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', keys: 'https://openrouter.ai/settings/keys', text: 'Uma conta só para centenas de modelos, de várias empresas.' },
  { name: 'Groq', url: 'https://api.groq.com/openai/v1', keys: 'https://console.groq.com/keys', text: 'Modelos abertos, com respostas muito rápidas.' },
  { name: 'DeepSeek', url: 'https://api.deepseek.com/v1', keys: 'https://platform.deepseek.com', text: 'Os modelos DeepSeek.' },
  { name: 'Mistral', url: 'https://api.mistral.ai/v1', keys: 'https://console.mistral.ai/api-keys', text: 'Os modelos Mistral.' },
  { name: 'xAI', url: 'https://api.x.ai/v1', keys: 'https://console.x.ai', text: 'Os modelos Grok.' },
];
let picked = KNOWN[0].name;

function renderAdd() {
  const known = KNOWN.find((k) => k.name === picked);
  setHTML($('ax-which'), [...KNOWN.map((k) => k.name), OTHER].map((name) => `<button type="button" value="${esc(name)}" aria-pressed="${name === picked}">${esc(name)}</button>`).join(''));
  $('ax-about').innerHTML = known ? `${esc(known.text)} <a href="${esc(known.keys)}" target="_blank" rel="noopener noreferrer">Criar uma chave</a>`
    : 'Qualquer serviço que se diga "compatível com a OpenAI", inclusive um servidor seu, na rede de casa.';
  $('ax-other').hidden = !!known;
  $('ax-optional').hidden = !!known;
  $('ax-url').required = !known;
}

$('ia-add').addEventListener('click', () => { $('ax-form').reset(); $('ax-msg').textContent = ''; picked = KNOWN[0].name; renderAdd(); $('axdlg').showModal(); });
$('ax-which').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { picked = b.value; $('ax-msg').textContent = ''; renderAdd(); $('ax-which').querySelector('[aria-pressed=true]').focus(); } });
$('axdlg').addEventListener('click', (ev) => { if (ev.target === $('axdlg') || ev.target.closest('[data-act=close]')) $('axdlg').close(); });
$('axdlg').addEventListener('close', () => { $('ax-key').value = ''; });
$('ax-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const go = $('ax-go'); if (go.disabled) return;
  const { name, url } = KNOWN.find((k) => k.name === picked) || { name: $('ax-name').value, url: $('ax-url').value };
  go.disabled = true; go.textContent = 'Conectando…'; $('ax-msg').textContent = '';
  try {
    ias = await api('/api/ia/adicionar', { name, url, key: $('ax-key').value });
    renderServices();
    $('axdlg').close();
    openService(ias.added, `Conectado, com ${num(iaOf(ias.added).models)} modelos. ${ias.keyTested ? 'Agora escolha um na aba Modelos.' : 'Este serviço só confere a chave no primeiro uso: isso acontece ao escolher o modelo.'}`);
  } catch (err) { $('ax-msg').textContent = `Não conectei: ${err.message}.`; }
  go.disabled = false; go.textContent = 'Conectar';
});
