/** Aba Galeria: as mídias que o bot mandou. */
import { $, ago, agoSpan, clock, esc, gb, icon, num, plural, setHTML } from '../base.js';
import { addTab, markDirty } from '../menu.js';
import { confirmDlg, hueOf, toast } from '../pecas.js';
import { api } from '../api.js';
import { sourceText } from '../config.js';

addTab('galeria', {
  title: 'Galeria', desc: 'Os memes, figurinhas, músicas e vídeos que o bot mandou nos últimos dias.',
  load: loadGallery, refresh: () => loadGallery(true), every: 5, unsaved: () => galleryDirty(),
  owns: (key) => key === 'GALERIA_DIAS', reset: () => saveGalleryDays(null),
});

let gal = null, galKind = 'all', galDraft = null, galOpen = null;
const GAL_KINDS = [['all', 'Tudo'], ['meme', 'Memes'], ['figurinha', 'Figurinhas'], ['musica', 'Músicas'], ['video', 'Vídeos']];
const fileUrl = (id) => `/api/galeria/arquivo?id=${encodeURIComponent(id)}`;
const sizeText = (b) => (b >= 1073741824 ? `${gb(b)} GB` : `${Math.max(0.1, b / 1048576).toFixed(1).replace('.', ',')} MB`);
const galleryDirty = () => galDraft !== null && gal !== null && galDraft.trim() !== String(gal.days);
async function loadGallery(quiet) {
  try {
    applyGallery(await api('/api/galeria'));
    $('gal-error').innerHTML = '';
  } catch (err) { if (!quiet || !gal) $('gal-error').innerHTML = `<div class="notice err">${esc(err.message)}</div>`; }
}

function applyGallery(g) {
  gal = g;
  if (galDraft === null) $('opt-GALERIA_DIAS').value = g.days;
  $('src-GALERIA_DIAS').innerHTML = sourceText('GALERIA_DIAS', { GALERIA_DIAS: g.option });
  renderGallery(); updateGalleryBar();
}

function galItems() {
  const q = $('gal-search').value.trim().toLowerCase();
  return gal.items.filter((i) => (galKind === 'all' || i.kind === galKind) &&
    (!q || [i.user, i.chat, i.args, i.title, i.command].some((v) => String(v || '').toLowerCase().includes(q))));
}

const galLabel = (i) => i.args || i.title || i.command || gal.kinds[i.kind];
function tileHtml(i) {
  const src = fileUrl(i.id);
  let media;
  if (i.kind === 'video') media = `<video src="${src}#t=0.5" preload="metadata" muted playsinline tabindex="-1"></video><span class="tile-play">${icon('play')}</span>`;
  else if (i.kind === 'musica') media = `<span class="tile-audio" style="--h:${hueOf(i.title || i.args || i.id)}">${icon('music')}<span>${esc(i.title || i.args || 'Música')}</span></span>`;
  else media = `<img src="${src}" loading="lazy" alt="">`;
  return `<button class="tile" data-gal="${i.id}" aria-label="${esc(`${gal.kinds[i.kind]}: ${galLabel(i)}`)}">` +
    `<span class="tile-media ${i.kind}">${media}</span>` +
    `<span class="tile-cap"><b>${esc(galLabel(i))}</b><span class="muted">${esc(gal.kinds[i.kind])} · ${esc(i.user || '—')} · ${agoSpan(i.createdAt)}</span></span></button>`;
}

function renderGallery() {
  const counts = { all: gal.items.length };
  for (const i of gal.items) counts[i.kind] = (counts[i.kind] || 0) + 1;
  setHTML($('g-kind'), GAL_KINDS.map(([k, label]) => `<button data-kind="${k}" aria-pressed="${k === galKind}">${label}<span class="n">${num(counts[k] || 0)}</span></button>`).join(''));
  const off = !(gal.days > 0);
  setHTML($('gal-off'), off ? '<div class="notice">A galeria está desligada e o bot não guarda cópias. Para ligar, escolha por quantos dias guardar no fim da página.</div>' : '');
  const list = galItems();
  setHTML($('gallery'), list.length ? list.map(tileHtml).join('')
    : `<div class="empty">${gal.items.length ? 'Nada com esse filtro.' : off ? 'Nada guardado.' : 'Nada guardado ainda. Cada meme, figurinha, música ou vídeo que o bot mandar aparece aqui.'}</div>`);
  $('g-foot').textContent = gal.items.length
    ? `${plural(gal.items.length, 'item', 'itens')} · ${sizeText(gal.bytes)}${gal.days > 0 ? ` · cada um fica ${plural(gal.days, 'dia', 'dias')}` : ''}`
    : '';
  $('g-clear').disabled = !gal.items.length;
}

$('g-kind').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-kind]'); if (!b || !gal) return;
  galKind = b.dataset.kind; renderGallery();
});

$('gal-search').addEventListener('input', () => gal && renderGallery());
$('gallery').addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-gal]');
  if (t) openViewer(Number(t.dataset.gal));
});

function openViewer(id) {
  const list = galItems();
  const idx = list.findIndex((i) => i.id === id);
  if (idx < 0) return;
  const i = list[idx], src = fileUrl(i.id);
  galOpen = id;
  const box = $('v-media');
  box.className = `viewer-media ${i.kind}`;
  if (i.kind === 'video') box.innerHTML = `<video src="${src}" controls autoplay playsinline></video>`;
  else if (i.kind === 'musica') box.innerHTML = `<div class="viewer-audio" style="--h:${hueOf(i.title || i.args || i.id)}">${icon('music')}<b>${esc(i.title || 'Música')}</b><audio src="${src}" controls autoplay></audio></div>`;
  else box.innerHTML = `<img src="${src}" alt="${esc(galLabel(i))}">`;
  $('v-kind').textContent = gal.kinds[i.kind];
  $('v-title').textContent = galLabel(i);
  const leaves = gal.days > 0 ? new Date(i.createdAt + gal.days * 86400000).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' }) : '';
  $('v-facts').innerHTML = [
    ['Quem pediu', esc(i.user || '—')],
    ['Onde', esc(i.chat || '—')],
    ['Quando', `${clock(i.createdAt)} · ${ago(i.createdAt)}`],
    ['Comando', `<span class="mono">${esc(i.command || '—')}</span>`],
    i.kind === 'musica' && i.args ? ['Pedido', esc(i.args)] : null,
    ['Tamanho', sizeText(i.size)],
    leaves ? ['Sai da galeria', `em ${leaves}`] : null,
  ].filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('v-prev').disabled = idx === 0;
  $('v-next').disabled = idx === list.length - 1;
  $('v-pos').textContent = `${idx + 1} de ${list.length}`;
  if (!$('viewer').open) $('viewer').showModal();
}

function stepViewer(d) {
  const list = galItems();
  const next = list[list.findIndex((i) => i.id === galOpen) + d];
  if (next) openViewer(next.id);
}

$('v-prev').addEventListener('click', () => stepViewer(-1));
$('v-next').addEventListener('click', () => stepViewer(1));
$('v-close').addEventListener('click', () => $('viewer').close());
$('viewer').addEventListener('click', (ev) => { if (ev.target === $('viewer')) $('viewer').close(); });
$('viewer').addEventListener('close', () => { $('v-media').innerHTML = ''; galOpen = null; }); // para o vídeo e a música
$('viewer').addEventListener('keydown', (ev) => {
  if (ev.target.closest('video, audio')) return;
  if (ev.key === 'ArrowLeft') stepViewer(-1);
  if (ev.key === 'ArrowRight') stepViewer(1);
});

$('v-download').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = `${fileUrl(galOpen)}&baixar=1`; a.download = '';
  document.body.appendChild(a); a.click(); a.remove();
});

$('v-delete').addEventListener('click', async () => {
  const id = galOpen;
  if (!(await confirmDlg({ title: 'Apagar da galeria?', text: 'Só a cópia guardada neste computador é apagada. O que foi mandado no WhatsApp continua lá.', ok: 'Apagar', danger: true }))) return;
  const list = galItems();
  const idx = list.findIndex((i) => i.id === id);
  const next = list[idx + 1] || list[idx - 1];
  try { applyGallery(await api('/api/galeria/apagar', { id })); toast('Apagado da galeria.'); } catch (err) { return toast(err.message, true); }
  if (next && galItems().some((i) => i.id === next.id)) openViewer(next.id); else $('viewer').close();
});

$('g-clear').addEventListener('click', async () => {
  if (!(await confirmDlg({ title: `Apagar ${plural(gal.items.length, 'item', 'itens')} da galeria?`, text: 'As cópias guardadas neste computador são apagadas e não dá para desfazer. O que foi mandado no WhatsApp continua lá.', ok: 'Apagar tudo', danger: true }))) return;
  try { applyGallery(await api('/api/galeria/apagar', { all: true })); toast('Galeria apagada.'); } catch (err) { toast(err.message, true); }
});

function updateGalleryBar() {
  $('g-keep-save').hidden = !galleryDirty();
  markDirty('galeria', galleryDirty());
}

$('opt-GALERIA_DIAS').addEventListener('input', (ev) => { galDraft = ev.target.value; updateGalleryBar(); });
$('g-keep-save').addEventListener('click', () => saveGalleryDays(galDraft));
async function saveGalleryDays(value) {
  const v = value == null ? null : String(value).trim();
  if (v !== null && gal) {
    const days = Number(v);
    const lost = days > 0 ? gal.items.filter((i) => i.createdAt < Date.now() - days * 86400000).length : gal.items.length;
    if (lost && !(await confirmDlg({
      title: days > 0 ? `Guardar só ${plural(days, 'dia', 'dias')}?` : 'Desligar a galeria?',
      text: days > 0 ? `${plural(lost, 'item mais antigo que isso é apagado', 'itens mais antigos que isso são apagados')} agora.` : `O bot para de guardar cópias e ${plural(lost, 'item guardado é apagado', 'itens guardados são apagados')}.`,
      ok: days > 0 ? 'Salvar e apagar' : 'Desligar e apagar', danger: true,
    }))) return;
  }
  try {
    const g = await api('/api/config', { changes: { GALERIA_DIAS: v }, view: 'galeria' });
    galDraft = null;
    applyGallery(g);
    toast('Salvo. Já está valendo no bot.');
  } catch (err) { toast(`Não salvei: ${err.message}`, true); }
}
