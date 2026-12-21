/** Entrar e sair (só com PAINEL_SENHA). */
import { $ } from './base.js';
import { askLogin, setNeedLogin, showTab } from './menu.js';
import { api } from './api.js';

$('login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('login-err').textContent = '';
  try {
    await api('/api/login', { password: $('login-pass').value });
    $('login-pass').value = ''; setNeedLogin(false); $('logout').hidden = false; showTab();
  } catch (err) { $('login-err').textContent = err.message; }
});

$('logout').addEventListener('click', async () => { await api('/api/sair', {}).catch(() => {}); askLogin(); });
