const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
// localStorage can throw (private mode, blocked storage): the app still works, it just forgets.
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const marks = store.get('marks', {});            // id -> { saved, applied, hidden }
const lastVisit = store.get('lastVisit', 0);
const FILTERS = ['it', 'osijek', 'remote', 'hr', 'intl', 'new'];
const VIEWS = ['all', 'saved', 'applied', 'hidden'];
let active = new Set(store.get('filters', []).filter((f) => FILTERS.includes(f)));
let view = VIEWS.includes(store.get('view')) ? store.get('view') : 'all';
let sort = store.get('sort', 'best') === 'newest' ? 'newest' : 'best';
let data = { jobs: [] };

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Job links come from scraped pages: only allow http(s), never javascript: or data: URLs.
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } };
const ago = (iso) => {
  if (!iso) return '';
  const h = (Date.now() - new Date(iso)) / 36e5;
  if (h < 1) return 'now';
  if (h < 24) return `${Math.round(h)}h`;
  const d = Math.round(h / 24);
  return d < 60 ? `${d}d` : `${Math.round(d / 30)}mo`;
};
const isNew = (j) => new Date(j.firstSeen) > lastVisit;
// when the app noticed it, or when it was posted if that's earlier (a 2-year-old evergreen ad isn't "new")
const shownDate = (j) => [j.posted, j.firstSeen].filter(Boolean).sort()[0];

const tests = {
  it: (j) => j.it, osijek: (j) => j.osijek && !j.remote, remote: (j) => j.remote,
  hr: (j) => j.market === 'hr', intl: (j) => j.market === 'intl', new: isNew,
};
const groupOf = (f) => document.querySelector(`#filters [data-f="${f}"]`)?.dataset.g || f;

// Same group = OR, different groups = AND
function matchesFilters(j) {
  const groups = {};
  for (const f of active) (groups[groupOf(f)] ||= []).push(f);
  return Object.values(groups).every((fs) => fs.some((f) => tests[f](j)));
}
const inView = (j) => {
  const m = marks[j.id] || {};
  return view === 'all' ? !m.hidden : m[view];
};

function visibleJobs() {
  const q = $('#q').value.trim().toLowerCase();
  const jobs = data.jobs.filter((j) => inView(j) && matchesFilters(j) &&
    (!q || `${j.title} ${j.company} ${j.location} ${j.source}`.toLowerCase().includes(q)));
  if (sort === 'newest') jobs.sort((a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || ''));
  return jobs;   // jobs.json is already in best-match order
}

const icon = (act, on, label, onText, offText) =>
  `<button class="icon${on ? ' on' : ''}" data-act="${act}" aria-pressed="${!!on}" aria-label="${label}" title="${label}">${on ? onText : offText}</button>`;

function row(j) {
  const m = marks[j.id] || {};
  const url = esc(safeUrl(j.url));
  const where = j.remote ? 'Remote' : (j.location || 'Osijek');
  const tags = [
    isNew(j) && '<span class="tag new">New</span>',
    j.it && '<span class="tag it">IT</span>',
    j.remote ? '<span class="tag">Remote</span>' : j.osijek && '<span class="tag">Osijek</span>',
    j.market === 'intl' && `<span class="tag">${j.region === 'english' ? 'UK/US market' : 'International'}</span>`,
    j.salary && `<span class="tag money">${esc(j.salary)}</span>`,
  ].filter(Boolean).join('');
  return `<li class="job${isNew(j) ? ' is-new' : ''}${m.applied ? ' applied' : ''}" data-id="${esc(j.id)}">
    <div class="job-main">
      <h2><a href="${url}" target="_blank" rel="noopener">${esc(j.title)}</a></h2>
      <p class="meta">${[j.company, where, ago(shownDate(j)), j.source].filter(Boolean).map(esc).join(' · ')}</p>
      ${tags ? `<div class="tags">${tags}</div>` : ''}
    </div>
    <div class="job-actions">
      ${icon('saved', m.saved, m.saved ? 'Unsave' : 'Save', '★', '☆')}
      ${icon('applied', m.applied, m.applied ? 'Mark as not applied' : 'Mark as applied', '✓', '✓')}
      ${icon('hidden', m.hidden, m.hidden ? 'Unhide' : 'Hide', '↺', '✕')}
    </div></li>`;
}

function render() {
  const jobs = visibleJobs();
  $('#count').textContent = `${jobs.length} job${jobs.length === 1 ? '' : 's'}`;
  $('#empty').hidden = jobs.length > 0;
  $('#empty').textContent = view === 'hidden' ? 'No hidden jobs. Hide one with ✕ to move it here.'
    : view !== 'all' ? `Nothing ${view} yet.` : 'No jobs match these filters.';
  let html = '';
  let dividerDone = sort !== 'newest' || !jobs.some(isNew);
  for (const j of jobs) {
    if (!dividerDone && !isNew(j)) { html += '<li class="divider" role="separator">Seen before</li>'; dividerDone = true; }
    html += row(j);
  }
  $('#list').innerHTML = html;
}

function syncControls() {
  const counts = { all: 0, saved: 0, applied: 0, hidden: 0 };
  for (const j of data.jobs) {
    const m = marks[j.id] || {};
    if (!m.hidden) counts.all++;
    for (const k of ['saved', 'applied', 'hidden']) if (m[k]) counts[k]++;
  }
  $$('#filters [data-f]').forEach((b) => {
    const on = active.has(b.dataset.f);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  });
  $('#clear').hidden = active.size === 0;
  $$('#views [data-v]').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === view);
    b.setAttribute('aria-pressed', b.dataset.v === view);
    const label = { all: 'Jobs', saved: 'Saved', applied: 'Applied', hidden: 'Hidden' }[b.dataset.v];
    b.textContent = counts[b.dataset.v] ? `${label} ${counts[b.dataset.v]}` : label;
  });
  $('#sort').value = sort;
}
const update = () => { syncControls(); render(); };

$('#list').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act) return;
  const id = e.target.closest('.job').dataset.id;
  marks[id] = { ...marks[id], [act]: !marks[id]?.[act] };
  store.set('marks', marks);
  update();
});
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'clear') active.clear();
  else if (active.has(b.dataset.f)) active.delete(b.dataset.f);
  else active.add(b.dataset.f);
  store.set('filters', [...active]);
  update();
});
$('#views').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  view = b.dataset.v;
  store.set('view', view);
  update();
});
$('#sort').addEventListener('change', (e) => { sort = e.target.value; store.set('sort', sort); render(); });
$('#q').addEventListener('input', render);

// --- Add a job: publishes the pasted text to the private "<topic>-add" ntfy topic; the next scrape picks it up ---
const dialog = $('#add');
const NTFY = 'https://ntfy.sh';
$('#add-open').addEventListener('click', () => {
  $('#add-topic').value = store.get('ntfyTopic', '');
  $('#add-msg').textContent = '';
  dialog.showModal();
  ($('#add-topic').value ? $('#add-text') : $('#add-topic')).focus();
});
$('#add-cancel').addEventListener('click', () => dialog.close());
$('#add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#add-text').value.trim();
  const topic = $('#add-topic').value.trim().replace(/-add$/, '');
  const msg = $('#add-msg');
  if (!/^[\w-]{1,64}$/.test(topic)) { msg.textContent = 'Enter your ntfy topic (letters, numbers, - and _).'; return; }
  if (!text) { msg.textContent = 'Paste the post first.'; return; }
  $('#add-submit').disabled = true;
  msg.textContent = 'Sending…';
  try {
    const res = await fetch(`${NTFY}/${encodeURIComponent(topic)}-add`, { method: 'POST', body: text });
    if (!res.ok) throw new Error(res.status);
    store.set('ntfyTopic', topic);
    $('#add-text').value = '';
    msg.textContent = '✓ Sent. It will appear in the list after the next update (within 30 min).';
    setTimeout(() => dialog.open && dialog.close(), 2500);
  } catch {
    msg.textContent = 'Could not send. Check your connection and topic, then try again.';
  } finally { $('#add-submit').disabled = false; }
});

async function load() {
  try {
    const res = await fetch(`jobs.json?t=${Date.now()}`);
    data = await res.json();
  } catch {
    $('#updated').textContent = 'Could not load jobs. Check your connection.';
    return;
  }
  $('#updated').textContent = `Updated ${ago(data.updated) === 'now' ? 'just now' : `${ago(data.updated)} ago`} · ${data.jobs.length} jobs`;
  $('#status').innerHTML = Object.entries(data.status || {}).map(([n, s]) =>
    `<li>${s.ok ? '✅' : '<span class="bad">⚠️</span>'} ${esc(n)}: ${s.skipped ? 'skipped this run' : s.ok ? `${s.kept} kept / ${s.raw} scanned` : esc(s.error || 'failed')}</li>`).join('');
  update();
}

load();
window.addEventListener('pagehide', () => store.set('lastVisit', Date.now()));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
