/** Os pedidos ao bot (/api/…) e se ele está respondendo. */
import { $, signal } from './base.js';
import { askLogin } from './menu.js';

export let online = true; // a última resposta chegou?
export const onlineChanged = signal();

export async function api(path, body) {
  const opts = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel': '1' }, body: JSON.stringify(body),
  };
  let res;
  try {
    res = await fetch(path, { ...opts, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    setOnline(false);
    throw new Error('sem conexão com o bot (ele está ligado?)');
  }
  setOnline(true);
  if (res.status === 401 && path !== '/api/login') { askLogin(); throw new Error('entre com a senha'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function setOnline(ok) {
  if (ok === online && $('live').dataset.set) return;
  online = ok; $('live').dataset.set = '1';
  $('live').classList.toggle('off', !ok);
  $('live').lastElementChild.textContent = ok ? 'ao vivo' : 'sem conexão com o bot';
  onlineChanged();
}
