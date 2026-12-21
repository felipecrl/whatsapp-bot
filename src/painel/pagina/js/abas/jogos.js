/** Aba Jogos: os que estão rolando e a duração de cada um. */
import { $, esc, icon, plural, setHTML } from '../base.js';
import { addTab, markDirty } from '../menu.js';
import { confirmDlg, toast } from '../pecas.js';
import { api } from '../api.js';
import { loadState } from '../estado.js';
import { sourceText } from '../config.js';

addTab('jogos', {
  title: 'Jogos', desc: 'Os jogos rolando agora e quanto tempo cada um dura.',
  load: loadGames, refresh: () => loadGames(true), every: 1, unsaved: () => gameChanges().length,
  owns: (key) => GAME_KEYS.includes(key), reset: (key) => saveGames({ [key]: null }),
});

const GAME_KEYS = ['SEG10_WINDOW_SEC', 'QUIZ_WINDOW_SEC', 'VOTACAO_WINDOW_SEC', 'IMPOSTOR_WINDOW_SEC'];
const GAME_INFO = {
  seg10: { icon: 'clock', name: 'Desafio', the: 'o desafio' }, quiz: { icon: 'sparkles', name: 'Quiz', the: 'o quiz' },
  votacao: { icon: 'check', name: 'Votação', the: 'a votação' }, impostor: { icon: 'user', name: 'Impostor', the: 'o impostor' },
};

let games = null, gdraft = null;
const gameChanges = () => (games && gdraft ? GAME_KEYS.filter((k) => String(gdraft[k]).trim() !== String(games.values[k])) : []);
async function loadGames(quiet) {
  try {
    const g = await api('/api/jogos');
    const keep = gameChanges().length > 0;
    games = g;
    if (!keep) gdraft = { ...g.values };
    $('j-error').innerHTML = '';
    renderGames(keep);
  } catch (err) { if (!quiet || !games) $('j-error').innerHTML = `<div class="notice err">${esc(err.message)}</div>`; }
}

function gameRow(x) {
  const info = GAME_INFO[x.type] || { icon: 'dice', name: x.type, the: 'o jogo' };
  let detail = '';
  if (x.type === 'seg10') detail = 'Esperando alguém responder.';
  else if (x.type === 'quiz') detail = `${esc(x.pergunta || '—')}${x.resposta ? `<details><summary>ver a resposta</summary>${esc(x.resposta)}</details>` : ''}`;
  else if (x.type === 'votacao') detail = `${esc(x.tema || '—')}<div class="votes"><span class="badge">${plural(x.votos.sim, 'voto sim', 'votos sim')}</span><span class="badge">${plural(x.votos.nao, 'voto não', 'votos não')}</span></div>`;
  else if (x.type === 'impostor') detail = `“${esc(x.frase || '—')}”${x.alvo ? `<details><summary>ver quem disse</summary>${esc(x.alvo)}</details>` : ''}`;
  const what = `${info.the} em ${x.chatName}`;
  return `<div class="game"><span class="game-type">${icon(info.icon)}</span>` +
    `<div style="min-width:0"><div class="game-title">${esc(info.name)} <span class="muted small mono">${esc(games.names[x.type] || '')}</span></div>` +
    `<div class="game-sub">em <b>${esc(x.chatName)}</b>${x.hostName ? ` · começado por ${esc(x.hostName)}` : ''}</div>` +
    `<div class="game-detail">${detail}</div></div>` +
    `<div class="game-time"><span data-left="${x.expiresAt}"></span> <span class="muted">para acabar</span>` +
    `<div class="meter"><span data-bar-from="${x.startedAt}" data-bar-to="${x.expiresAt}"></span></div></div>` +
    (x.canFinish ? `<button class="ghost small danger" data-game-end="${esc(x.chatJid)}" data-what="${esc(what)}">${icon('stop')}Encerrar</button>` : '<span></span>') +
    `</div>`;
}

function renderGames(keepInputs) {
  const g = games;
  $('j-count').textContent = g.games.length ? plural(g.games.length, 'jogo', 'jogos') : '';
  setHTML($('games'), g.games.length ? g.games.map(gameRow).join('')
    : '<div class="empty" style="padding:22px 18px">Nenhum jogo rolando agora. Quando alguém começar um, ele aparece aqui com o tempo que falta.</div>');
  for (const [type, name] of Object.entries(g.names)) $(`jn-${type}`).textContent = name;
  for (const k of GAME_KEYS) {
    $(`src-${k}`).innerHTML = sourceText(k, g.options);
    if (!keepInputs) $(`opt-${k}`).value = gdraft[k];
  }
  updateGameBar();
}

function updateGameBar() {
  const n = gameChanges().length;
  $('savebar-jogos').hidden = !n;
  $('savebar-jogos-text').textContent = `${n} opção(ões) alterada(s), ainda não salva(s)`;
  markDirty('jogos', n);
}

$('view-jogos').addEventListener('input', (ev) => {
  const k = ev.target.id ? ev.target.id.slice(4) : '';
  if (!GAME_KEYS.includes(k) || !gdraft) return;
  gdraft[k] = ev.target.value; updateGameBar();
});

async function saveGames(changes) {
  try {
    games = await api('/api/config', { changes, view: 'jogos' });
    gdraft = { ...games.values };
    renderGames(false);
    toast('Salvo. Vale para os próximos jogos.');
  } catch (err) { toast(`Não salvei: ${err.message}`, true); }
}

$('j-save').addEventListener('click', () => {
  const changes = {};
  for (const k of gameChanges()) changes[k] = String(gdraft[k]).trim();
  if (Object.keys(changes).length) saveGames(changes);
});

$('j-discard').addEventListener('click', () => { gdraft = { ...games.values }; renderGames(false); });
$('games').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-game-end]');
  if (!b) return;
  if (!(await confirmDlg({ title: `Encerrar ${b.dataset.what}?`, text: 'O jogo acaba agora e o grupo recebe a mesma mensagem de quando o tempo esgota.', ok: 'Encerrar', cancel: 'Voltar', danger: true }))) return;
  b.disabled = true;
  try {
    games = await api('/api/jogos/encerrar', { chatJid: b.dataset.gameEnd });
    renderGames(gameChanges().length > 0);
    toast('Jogo encerrado.');
    loadState();
  } catch (err) { toast(err.message, true); b.disabled = false; }
});
