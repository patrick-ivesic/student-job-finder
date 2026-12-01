// Studentski poslovi Osijek: one page, plain clicks, no framework.
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
// localStorage can throw (private mode, blocked storage): the app still works, it just forgets.
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const marks = store.get('marks', {});            // id -> { saved, applied, hidden }
const lastVisit = store.get('lastVisit', 0);
const FILTERS = {
  it: { group: 'type', test: (j) => j.it },
  osijek: { group: 'where', test: (j) => j.osijek && !j.remote },
  remote: { group: 'where', test: (j) => j.remote },
  hr: { group: 'market', test: (j) => j.market === 'hr' },
  intl: { group: 'market', test: (j) => j.market === 'intl' },
  new: { group: 'new', test: (j) => isNew(j) },
};
let active = new Set(store.get('filters', []).filter((f) => f in FILTERS));
let sort = store.get('sort', 'best') === 'newest' ? 'newest' : 'best';
let view = 'all';
let open = null;          // id of the expanded card
let data = { jobs: [] };

// ---------- helpers ----------
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Job links come from scraped pages: only allow http(s), never javascript: or data: URLs.
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } };
// Croatian plurals: 1 posao, 2–4 posla, 5+ poslova (21 posao, 22 posla, 25 poslova)
const pr = new Intl.PluralRules('hr');
const poslova = (n) => `${n} ${{ one: 'posao', few: 'posla' }[pr.select(n)] || 'poslova'}`;
const isNew = (j) => new Date(j.firstSeen) > lastVisit;
// when the app noticed it, or when it was posted if earlier (a 2-year-old evergreen ad isn't "new")
const shownDate = (j) => [j.posted, j.firstSeen].filter(Boolean).sort()[0];
const DAY = 864e5;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
// Relative while recent, a real date after a week
function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const h = (Date.now() - d) / 36e5;
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / DAY);
  if (h < 1) return 'upravo';
  if (days === 0) return `prije ${Math.floor(h)} h`;
  if (days === 1) return 'jučer';
  if (days < 7) return `prije ${days} dana`;
  return d.toLocaleDateString('hr-HR', { day: 'numeric', month: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
const JOB_TYPES = { 'Full-time': 'Puno radno vrijeme', 'Part-time': 'Nepuno radno vrijeme', Internship: 'Praksa',
  Temporary: 'Privremeno', Contract: 'Ugovor', Volunteer: 'Volontiranje' };
const jobType = (t = '') => t.split(', ').map((x) => JOB_TYPES[x] || x).join(', ');
const sourceName = (j) => (j.source === 'company careers' ? `Karijere ${j.company}` : j.source);
// Logo saved by the scraper (same origin), else the company's initial on a tint
const logo = (j) => (j.logo
  ? `<img class="logo" src="${esc(j.logo)}" alt="" loading="lazy" width="44" height="44">`
  : `<span class="logo logo-letter" aria-hidden="true">${esc((j.company || j.title || '?').trim()[0].toUpperCase())}</span>`);

// ---------- filtering ----------
function matchesFilters(j) {
  const groups = {};
  for (const f of active) (groups[FILTERS[f].group] ||= []).push(f);   // same group = OR, groups = AND
  return Object.values(groups).every((fs) => fs.some((f) => FILTERS[f].test(j)));
}
// "Poslovi" = real openings; "Otvorene prijave" = always-open "send us your CV" posts
const inView = (j) => {
  const m = marks[j.id] || {};
  if (view === 'all') return !m.hidden && !j.openApp;
  if (view === 'open') return !m.hidden && j.openApp;
  return m[view];
};
function visibleJobs() {
  const q = $('#q').value.trim().toLowerCase();
  const jobs = data.jobs.filter((j) => inView(j) && matchesFilters(j) &&
    (!q || `${j.title} ${j.company} ${j.location} ${j.source}`.toLowerCase().includes(q)));
  if (sort === 'newest') jobs.sort((a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || ''));
  return jobs;   // jobs.json is already in best-match order
}

// ---------- rendering ----------
function card(j) {
  const m = marks[j.id] || {};
  const isOpen = open === j.id;
  const where = j.remote ? 'Na daljinu' : (j.location || 'Osijek');
  const tags = [
    isNew(j) && '<span class="tag tag-new">Novo</span>',
    j.it && '<span class="tag">IT</span>',
    j.salary && `<span class="tag">${esc(j.salary)}</span>`,
    m.saved && '<span class="tag tag-mark">Spremljeno</span>',
    m.applied && '<span class="tag tag-mark">Prijavljeno</span>',
  ].filter(Boolean).join('');
  const facts = [
    j.salary && ['Plaća', j.salary],
    j.jobType && ['Vrsta', jobType(j.jobType)],
    ['Mjesto', where],
    shownDate(j) && ['Objavljeno', when(shownDate(j))],
  ].filter((f) => f && f[1]);
  return `<li class="card${isOpen ? ' open' : ''}${m.applied ? ' applied' : ''}" data-id="${esc(j.id)}">
    <button class="card-head" type="button" aria-expanded="${isOpen}">
      ${logo(j)}
      <span class="card-main">
        <span class="card-title">${esc(j.title)}</span>
        <span class="card-sub">${esc([j.company, where].filter(Boolean).join(' · '))}</span>
        ${tags ? `<span class="tags">${tags}</span>` : ''}
      </span>
      <span class="card-age">${esc(when(shownDate(j)))}</span>
    </button>
    ${isOpen ? `<div class="details">
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <p class="summary">${j.summary ? esc(j.summary) : 'Ova stranica ne daje opis. Otvori oglas za sve detalje.'}</p>
      <div class="actions">
        <a class="btn btn-primary" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener">Otvori oglas ↗</a>
        <button type="button" class="btn" data-mark="saved" aria-pressed="${!!m.saved}">${m.saved ? 'Spremljeno ✓' : 'Spremi'}</button>
        <button type="button" class="btn" data-mark="applied" aria-pressed="${!!m.applied}">${m.applied ? 'Prijavljeno ✓' : 'Prijavio/la sam se'}</button>
        <button type="button" class="btn btn-quiet" data-mark="hidden" aria-pressed="${!!m.hidden}">${m.hidden ? 'Vrati na popis' : 'Sakrij'}</button>
      </div>
      <p class="source">Izvor: ${esc(sourceName(j))}</p>
    </div>` : ''}
  </li>`;
}

const EMPTY = {
  all: 'Trenutno nema poslova. Novi stižu svakih 30 minuta.',
  saved: 'Još nema spremljenih poslova. Otvori posao i klikni „Spremi”.',
  applied: 'Ovdje će biti poslovi na koje si se prijavio/la.',
  hidden: 'Nema skrivenih poslova.',
  open: 'Trenutno nema otvorenih prijava. Ovdje se pojavljuju tvrtke koje stalno primaju životopise.',
};
function render() {
  const jobs = visibleJobs();
  $('#list').innerHTML = jobs.map(card).join('');
  const filtered = active.size > 0 || $('#q').value.trim();
  $('#empty').hidden = jobs.length > 0;
  $('#empty').innerHTML = filtered ? 'Nijedan posao ne odgovara filterima. <button type="button" class="link" data-clear>Očisti filtere</button>' : EMPTY[view];
  const narrowed = filtered || view !== 'all';
  const total = data.jobs.filter((j) => !marks[j.id]?.hidden && !j.openApp).length;
  $('#count').textContent = narrowed ? `od ${total} ukupno` : 'Svi poslovi';   // the headline shows the number in the list

  const counts = { saved: 0, applied: 0, hidden: 0 };
  for (const j of data.jobs) for (const k in counts) if (marks[j.id]?.[k]) counts[k]++;   // only jobs still listed
  counts.open = data.jobs.filter((j) => j.openApp && !marks[j.id]?.hidden).length;
  $$('#tabs [data-v]').forEach((b) => {
    b.setAttribute('aria-current', b.dataset.v === view ? 'page' : 'false');
    const n = counts[b.dataset.v];
    b.dataset.count = n || '';
  });
  $$('#chips [data-f]').forEach((b) => b.setAttribute('aria-pressed', active.has(b.dataset.f)));
  $$('[data-sort]').forEach((b) => b.setAttribute('aria-checked', b.dataset.sort === sort));

  if (data.updated) {
    const fresh = data.jobs.filter((j) => isNew(j) && !marks[j.id]?.hidden && !j.openApp).length;
    $('#headline').innerHTML = narrowed ? esc(poslova(jobs.length))   // follows filters, search and tabs
      : fresh && lastVisit ? `${esc(poslova(fresh))} <em>novo</em>` : esc(poslova(total));
    const min = Math.round((Date.now() - new Date(data.updated)) / 6e4);
    $('#updated').textContent = `Ažurirano ${min < 1 ? 'upravo' : min < 60 ? `prije ${min} min` : when(data.updated)} · studentski, IT i remote poslovi`;
  }
}

// ---------- events ----------
$('#list').addEventListener('click', (e) => {
  const li = e.target.closest('.card');
  if (!li) return;
  const id = li.dataset.id;
  const mark = e.target.closest('[data-mark]');
  if (mark) {
    marks[id] = { ...marks[id], [mark.dataset.mark]: !marks[id]?.[mark.dataset.mark] };
    store.set('marks', marks);
    render();
    return;
  }
  if (e.target.closest('.card-head')) {
    open = open === id ? null : id;
    render();
    $(`.card[data-id="${CSS.escape(id)}"] .card-head`)?.focus({ preventScroll: true });
  }
});
$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  if (active.has(b.dataset.f)) active.delete(b.dataset.f); else active.add(b.dataset.f);
  store.set('filters', [...active]);
  render();
});
document.addEventListener('click', (e) => {
  const s = e.target.closest('[data-sort]');
  if (s) { sort = s.dataset.sort; store.set('sort', sort); render(); }
  if (e.target.closest('[data-clear]')) { active.clear(); $('#q').value = ''; store.set('filters', []); render(); }
});
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  view = b.dataset.v;
  open = null;
  render();
});
$('#q').addEventListener('input', render);

async function load() {
  try {
    const res = await fetch(`jobs.json?t=${Date.now()}`);
    data = await res.json();
  } catch {
    $('#updated').textContent = 'Nema veze. Prikazani su zadnji spremljeni poslovi.';
    return;
  }
  $('#status').innerHTML = Object.entries(data.status || {}).map(([n, s]) =>
    `<li><span class="dot${s.ok ? '' : ' bad'}"></span>${esc(n)}<span>${s.skipped ? 'preskočeno' : s.ok ? `${s.kept} od ${s.raw}` : esc(s.error || 'greška')}</span></li>`).join('');
  render();
}

load();
window.addEventListener('pagehide', () => store.set('lastVisit', Date.now()));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
