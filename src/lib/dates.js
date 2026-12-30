// Date helpers. All dates are ISO strings 'YYYY-MM-DD' handled in UTC.

export function parseISO(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 ? d : null; // rejects 2026-02-31
}

export function toISO(d) {
  return d.toISOString().slice(0, 10);
}

export function todayISO(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// 'dd/mm/yyyy', 'yyyy-mm-dd' or '5 de março de 2026' -> ISO, null when absent or not a real date.
export function parseBR(s) {
  const t = String(s || '').toLowerCase();
  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
  let iso = m && m[0];
  if (!iso && (m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t))) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (!iso && (m = /(\d{1,2})º?\s+de\s+([a-zç]+)\s+de\s+(\d{4})/.exec(t))) {
    const mes = MESES.indexOf(m[2].replace('marco', 'março')) + 1;
    iso = `${m[3]}-${String(mes).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return iso && parseISO(iso) ? iso : null;
}

export function diaSemana(iso) {
  return ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'][parseISO(iso).getUTCDay()];
}

export function formatBR(iso) {
  const d = parseISO(iso);
  if (!d) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

export function addDays(iso, n) {
  const d = parseISO(iso);
  if (!d || !Number.isFinite(n)) return '';
  d.setUTCDate(d.getUTCDate() + n);
  return Number.isNaN(d.getTime()) ? '' : toISO(d);
}

export function addMonths(iso, n) {
  const d = parseISO(iso);
  if (!d || !Number.isFinite(n)) return '';
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  if (Number.isNaN(d.getTime())) return '';
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return Number.isNaN(d.getTime()) ? '' : toISO(d);
}

export function diffDays(fromIso, toIso) {
  return Math.round((parseISO(toIso) - parseISO(fromIso)) / 86400000);
}

export function monthsBetween(a, b) {
  const A = parseISO(a);
  const B = parseISO(b);
  let m = (B.getUTCFullYear() - A.getUTCFullYear()) * 12 + (B.getUTCMonth() - A.getUTCMonth());
  if (B.getUTCDate() < A.getUTCDate()) m--;
  return m;
}

// End date of a term that starts at `inicio` and lasts `meses` months.
export function calcTermino(inicio, meses) {
  const fim = addMonths(inicio, meses);
  return fim ? addDays(fim, -1) : '';
}
