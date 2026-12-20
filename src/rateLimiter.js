const fs = require('fs');
const path = require('path');

const TIMEZONE = 'America/Sao_Paulo';

/**
 * Limita o uso por pessoa e por dia (meia-noite em São Paulo).
 * Persiste em JSON para não perder a contagem ao reiniciar o bot no mesmo dia.
 */
class RateLimiter {
  /** maxPerDay: número ou função (o painel muda a cota com o bot rodando). */
  constructor(file, maxPerDay) {
    this.file = file;
    this.maxPerDay = maxPerDay;
    this.data = this.#load();
  }

  get #max() {
    return typeof this.maxPerDay === 'function' ? this.maxPerDay() : this.maxPerDay;
  }

  #load() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }

  #save() {
    const today = this.#today();
    for (const [k, v] of Object.entries(this.data)) {
      if (!v || v.date !== today) delete this.data[k];
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  #today() {
    // Formato YYYY-MM-DD na fuso de São Paulo
    return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date());
  }

  #entry(userId) {
    const today = this.#today();
    let entry = this.data[userId];
    if (!entry || entry.date !== today) {
      entry = { date: today, count: 0 };
      this.data[userId] = entry;
    }
    return entry;
  }

  /** true se a pessoa ainda pode usar o bot hoje */
  check(userId) {
    return this.#entry(userId).count < this.#max;
  }

  /** Registra um uso. Retorna o total de usos hoje. */
  consume(userId) {
    const entry = this.#entry(userId);
    entry.count += 1;
    this.#save();
    return entry.count;
  }

  /** Consultas restantes hoje (0..maxPerDay) */
  remaining(userId) {
    return Math.max(0, this.#max - this.#entry(userId).count);
  }

  /** Uso de hoje de cada pessoa: [{ id, count }] (para o painel). */
  usageToday() {
    const today = this.#today();
    return Object.entries(this.data)
      .filter(([, v]) => v && v.date === today && v.count > 0)
      .map(([id, v]) => ({ id, count: v.count }));
  }

  /** Zera o uso de hoje de uma pessoa (pelo painel). Devolve true se ela tinha uso. */
  resetToday(userId) {
    const entry = this.data[userId];
    if (!entry || entry.date !== this.#today() || !entry.count) return false;
    delete this.data[userId];
    this.#save();
    return true;
  }
}

module.exports = RateLimiter;
