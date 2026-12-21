'use strict';
/**
 * O que o bot já viu no Telegram (data/telegram.json). A Bot API não lista os grupos do bot nem
 * diz quem é um @usuario, então ele anota:
 * - grupos: em que está (para o !Grupos e a aba Grupos do painel);
 * - pessoas: nome e @usuario de quem falou nos grupos em que ele responde (para o !Zoa @fulano).
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'data', 'telegram.json');
const MAX_USERS = 5000;

const groups = new Map(); // ID do bot → { name, members }
const users = new Map(); // ID do bot → { name, username }; quem falou por último fica no fim
const byUsername = new Map(); // usuario em minúsculas → ID do bot

function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const [id, g] of Object.entries(saved.groups || {})) groups.set(id, g);
    for (const [id, u] of Object.entries(saved.users || {})) {
      users.set(id, u);
      if (u.username) byUsername.set(u.username.toLowerCase(), id);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`⚠️  Telegram: não consegui ler ${FILE} (${err.message}); começando do zero`);
  }
}
load();

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const tmp = `${FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ groups: Object.fromEntries(groups), users: Object.fromEntries(users) }), { mode: 0o600 });
      fs.renameSync(tmp, FILE);
    } catch (err) {
      console.warn(`⚠️  Telegram: não consegui salvar ${FILE} (${err.message})`);
    }
  }, 2000);
  if (saveTimer.unref) saveTimer.unref();
}

/** Anota o grupo. Devolve true se é novo. */
function rememberGroup(id, name, members = null) {
  const old = groups.get(id);
  if (old && old.name === name && (members == null || old.members === members)) return false;
  groups.set(id, { name, members: members ?? (old ? old.members : null) });
  scheduleSave();
  return !old;
}

function forgetGroup(id) {
  if (groups.delete(id)) scheduleSave();
}

function rememberUser(id, name, username = '') {
  const old = users.get(id);
  if (old && old.name === name && old.username === username) return;
  if (old && old.username && byUsername.get(old.username.toLowerCase()) === id) byUsername.delete(old.username.toLowerCase());
  users.delete(id);
  users.set(id, { name, username });
  if (username) byUsername.set(username.toLowerCase(), id);
  if (users.size > MAX_USERS) {
    const [oldest, u] = users.entries().next().value;
    users.delete(oldest);
    if (u.username) byUsername.delete(u.username.toLowerCase());
  }
  scheduleSave();
}

module.exports = {
  forgetGroup,
  groups: () => [...groups.entries()].map(([id, g]) => ({ id, ...g })),
  idOf: (username) => byUsername.get(String(username).toLowerCase()) || null,
  nameOf: (id) => (users.get(id) || {}).name || '',
  rememberGroup,
  rememberUser,
};
