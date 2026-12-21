/**
 * 📜 Histórico local do dia — base para !QuemDisse e !Top10.
 * Zero IA, zero API externa: lê o arquivo do dia (src/core/historiaFile.js)
 * mesclado com o cache do WhatsApp. Por isso NÃO consomem a cota diária.
 */

/** Remove acentos e caixa — para busca tolerante ("café" casa com "cafe"). */
function stripAccents(s) {
  return String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function stripDevice(jid) {
  return String(jid || '').replace(/:\d+(?=@)/, '');
}

/**
 * Mensagens de HOJE no grupo vindas do WhatsApp (fuso local), normalizadas:
 * { id, autor, nome, texto, hora, ts } — ignora as respostas do próprio bot.
 * Busca aos poucos (200 → 500 → ... → limit) e para assim que alcança mensagens de ontem:
 * pedir 5000 de uma vez carregava semanas de histórico na aba a cada comando.
 * `cachedName(autor)` evita consultar o contato de quem já tem nome conhecido.
 */
async function todayMessages(chat, limit = 5000, { cachedName = () => '' } = {}) {
  const inicioDoDia = new Date();
  inicioDoDia.setHours(0, 0, 0, 0);
  const inicioMs = inicioDoDia.getTime();

  let all = [];
  const etapas = [200, 500, 1000, 2000, 5000].filter((n) => n < limit).concat(limit);
  for (const lim of etapas) {
    all = await chat.fetchMessages({ limit: lim });
    const maisAntiga = all.reduce((min, m) => Math.min(min, m.timestamp * 1000), Infinity);
    if (all.length < lim || maisAntiga < inicioMs) break; // acabou o histórico ou já chegou em ontem
  }

  const nomes = new Map();
  const msgs = [];
  const mediaMsgs = [];

  for (const m of all) {
    if (m.timestamp * 1000 < inicioMs) continue; // só hoje
    if (m.fromMe) continue; // ignora o bot

    // ⚠️ Em grupo, m.from é o grupo; o remetente real é m.author
    const autor = stripDevice(m.author || m.from);
    let nome = nomes.get(autor) || cachedName(autor) || (m._data && m._data.notifyName) || '';
    if (!nome) {
      try {
        nome = (await m.getContact()).pushname || 'Alguém';
      } catch {
        nome = 'Alguém';
      }
    }
    if (nome !== 'Alguém') nomes.set(autor, nome);

    const id = m.id && m.id._serialized ? m.id._serialized : undefined;
    const texto = (m.body || '').trim().replace(/\s+/g, ' ');
    const hora = new Date(m.timestamp * 1000).toTimeString().slice(0, 5);
    if (texto) msgs.push({ id, autor, nome, texto, hora, ts: m.timestamp });
    else mediaMsgs.push({ id, autor, nome, ts: m.timestamp });
  }

  return { msgs, mediaCount: mediaMsgs.length, mediaMsgs };
}

/**
 * Comando para o bot ("!Pesquisa ...", "!vote sim", "!quemdisse pizza"): não é conversa do grupo.
 * "!!!" sozinho (ênfase) continua sendo conversa.
 */
function isBotCommand(texto) {
  return /^![\p{L}\p{N}]/u.test(String(texto || '').trim());
}

/** Busca "quem disse X hoje" — substring, sem diferenciar caixa/acentos. */
function quemDisse(msgs, query) {
  const alvo = stripAccents(query);
  if (alvo.length < 2) return { found: [], tooShort: true };
  const found = msgs.filter((m) => stripAccents(m.texto).includes(alvo));
  return { found };
}

/** Estatísticas do dia por pessoa (agrupadas por autor JID). */
function stats(msgs) {
  const mapa = new Map();
  const get = (autor, nome) => {
    const key = stripDevice(autor) || nome || 'Alguém';
    if (!mapa.has(key)) mapa.set(key, { nome: nome || 'Alguém', msgs: 0, kkk: 0, mentions: 0 });
    const entry = mapa.get(key);
    if (nome && nome !== 'Alguém') entry.nome = nome;
    return entry;
  };

  for (const m of msgs) {
    const p = get(m.autor, m.nome);
    p.msgs += 1;
    p.kkk += (m.texto.toLowerCase().match(/\bk{3,}\b/g) || []).length;
    p.mentions += (m.texto.match(/@/g) || []).length;
  }

  const todos = [...mapa.values()];
  return {
    total: msgs.length,
    talkers: todos.slice().sort((a, b) => b.msgs - a.msgs || b.kkk - a.kkk),
    kkkTop: todos.slice().sort((a, b) => b.kkk - a.kkk).filter((p) => p.kkk > 0),
    mentionTop: todos.slice().sort((a, b) => b.mentions - a.mentions).filter((p) => p.mentions > 0),
  };
}

/** Texto do !Top10 (ranking do dia com tom seco e debochado). */
function top10Text(stats) {
  const lines = ['📊 *TOP DO DIA — quem não tem mais o que fazer*', ''];

  const medalhas = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
  lines.push('🗣️ *Quem mais encheu o saco:*');
  for (const [i, p] of stats.talkers.slice(0, 5).entries()) {
    lines.push(`${medalhas[i]} ${p.nome} — ${p.msgs > 1 ? p.msgs + ' msgs' : p.msgs + ' msg'}`);
  }
  lines.push('');

  if (stats.kkkTop.length) {
    lines.push('😂 *Rindo do nada ("kkk"):*');
    stats.kkkTop
      .slice(0, 3)
      .forEach((p, i) => lines.push(`${i === 0 ? '🏆' : '•'} ${p.nome} — ${p.kkk}x`));
    lines.push('');
  }

  if (stats.mentionTop.length) {
    lines.push('📣 *Alvos mais marcados:*');
    stats.mentionTop
      .slice(0, 3)
      .forEach((p, i) => lines.push(`${i === 0 ? '👑' : '•'} ${p.nome} — ${p.mentions}x`));
    lines.push('');
  }

  lines.push('_Trabalhar que é bom, nada._');
  return lines.join('\n');
}

/** Texto do !QuemDisse (tom seco e irônico). */
function quemDisseText(found, query, total) {
  if (!total) {
    return (
      `🤔 Você perguntou quem falou "${query}" num dia em que ninguém abriu a boca aqui. ` +
      'Ou tá ouvindo vozes ou confundiu o grupo.'
    );
  }
  if (!found.length) {
    return (
      `🔎 Ninguém falou "${query}" hoje. ` +
      'Ou foi ontem, ou você inventou isso na própria cabeça.'
    );
  }
  const lines = [`🔎 *Quem falou "${query}" hoje* (${found.length}):`, ''];
  for (const f of found.slice(0, 10)) {
    lines.push(`• ${f.nome} (${f.hora}): "${f.texto.slice(0, 180)}"`);
  }
  if (found.length > 10) {
    lines.push(`_...e mais ${found.length - 10}. Criatividade passou longe hoje._`);
  }
  return lines.join('\n');
}

/**
 * Mescla o log em arquivo (dia inteiro) com o cache do WhatsApp
 * (cobre o período em que o bot estava desligado). Deduplica por
 * remetente + hora + texto, para a mesma mensagem não contar duas vezes.
 * Devolve as mensagens em ordem de horário: as que o bot recuperou do WhatsApp entram no fim do
 * arquivo, e quem pega "as últimas N" (!Zoa, !Duelo, !Musica) recebia as do período desligado.
 * Comandos para o bot ficam de fora (o !QuemDisse achava o próprio pedido; o !Top10 contava comando).
 * @param {Array} fileEntries — linhas do data/historia/AAAA-MM-DD.jsonl
 * @param {{msgs: Array, mediaCount: number}} cache — retorno de todayMessages
 */
function mergeToday(fileEntries, cache) {
  const vistos = new Set();
  const msgs = [];
  const makeKey = (e) => {
    if (e.id) return `id:${e.id}`;
    return `${stripDevice(e.autor)}:${e.ts}:${(e.texto || '').slice(0, 40)}`;
  };
  const add = (e) => {
    if (!e || !e.autor || isBotCommand(e.texto)) return;
    const autor = stripDevice(e.autor);
    const key = makeKey(e);
    if (vistos.has(key)) return;
    vistos.add(key);
    msgs.push({
      ...e,
      autor,
      hora: e.hora || new Date(e.ts * 1000).toTimeString().slice(0, 5),
    });
  };
  for (const e of fileEntries) if (e.texto) add(e);
  for (const e of cache.msgs) add(e);
  msgs.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0)); // estável: mesmo segundo mantém a ordem

  const midiasVistas = new Set();
  let mediaCount = 0;
  const addMedia = (e) => {
    if (!e) return;
    const key = e.id ? `id:${e.id}` : `m:${stripDevice(e.autor)}:${e.ts}`;
    if (midiasVistas.has(key)) return;
    midiasVistas.add(key);
    mediaCount++;
  };
  for (const e of fileEntries) if (e.midia) addMedia(e);
  if (Array.isArray(cache.mediaMsgs)) {
    for (const e of cache.mediaMsgs) addMedia(e);
  } else {
    mediaCount += cache.mediaCount || 0;
  }
  return { msgs, mediaCount };
}

module.exports = { todayMessages, quemDisse, stats, top10Text, quemDisseText, mergeToday, isBotCommand };
