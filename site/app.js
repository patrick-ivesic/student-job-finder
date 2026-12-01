const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const marks = store.get('marks', {});            // id -> { saved, applied, hidden }
const lastVisit = store.get('lastVisit', 0);
let filter = store.get('filter', 'all');
let data = { jobs: [] };

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Job links come from scraped pages: only allow http(s), never javascript: or data: URLs.
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } };
const ago = (iso) => {
  if (!iso) return '';
  const h = (Date.now() - new Date(iso)) / 36e5;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
};
const isNew = (j) => new Date(j.firstSeen) > lastVisit;

const tests = {
  all: () => true, it: (j) => j.it, osijek: (j) => j.osijek && !j.remote, remote: (j) => j.remote,
  hr: (j) => j.market === 'hr', intl: (j) => j.market === 'intl', new: isNew,
  saved: (j) => marks[j.id]?.saved, applied: (j) => marks[j.id]?.applied, hidden: (j) => marks[j.id]?.hidden,
};
if (!tests[filter]) filter = 'all';
const showsHidden = () => ['saved', 'applied', 'hidden'].includes(filter);

function render() {
  const q = $('#q').value.trim().toLowerCase();
  const jobs = data.jobs.filter((j) =>
    (showsHidden() || !marks[j.id]?.hidden) &&
    tests[filter](j) &&
    (!q || `${j.title} ${j.company} ${j.location} ${j.source}`.toLowerCase().includes(q)));

  $('#count').textContent = `${jobs.length} job${jobs.length === 1 ? '' : 's'}`;
  $('#empty').hidden = jobs.length > 0;
  $('#empty').textContent = filter === 'hidden' ? 'No hidden jobs. Hide one with ✕ to move it here.' : 'No jobs match these filters.';
  $('#list').innerHTML = jobs.map((j) => {
    const m = marks[j.id] || {};
    const url = esc(safeUrl(j.url));
    const tags = [
      isNew(j) && '<span class="tag new">New</span>',
      j.it && '<span class="tag">💻 IT</span>',
      j.remote ? '<span class="tag">🌍 Remote</span>' : '<span class="tag">📍 Osijek</span>',
      j.region === 'english' && '<span class="tag">🇬🇧🇺🇸 English market</span>',
      j.salary && `<span class="tag money">💶 ${esc(j.salary)}</span>`,
    ].filter(Boolean).join('');
    return `<li class="job${m.applied ? ' applied' : ''}" data-id="${esc(j.id)}">
      <h2><a href="${url}" target="_blank" rel="noopener">${esc(j.title)}</a></h2>
      <div class="meta">${esc(j.company || '')}${j.location ? ' · ' + esc(j.location) : ''}</div>
      <div class="meta">${esc(j.source)} · ${ago(j.posted || j.firstSeen)}</div>
      <div class="tags">${tags}</div>
      <div class="actions">
        <a class="primary" href="${url}" target="_blank" rel="noopener">Open</a>
        <button data-act="saved" class="${m.saved ? 'on' : ''}" aria-pressed="${!!m.saved}">${m.saved ? '★ Saved' : '☆ Save'}</button>
        <button data-act="applied" class="${m.applied ? 'on' : ''}" aria-pressed="${!!m.applied}">✓ Applied</button>
        ${m.hidden ? '<button data-act="hidden" class="on">Unhide</button>' : '<button data-act="hidden" title="Hide" aria-label="Hide this job">✕</button>'}
      </div></li>`;
  }).join('');
}

$('#list').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act) return;
  const id = e.target.closest('.job').dataset.id;
  marks[id] = { ...marks[id], [act]: !marks[id]?.[act] };
  store.set('marks', marks);
  syncChips();
  render();
});

$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  filter = b.dataset.f;
  store.set('filter', filter);
  syncChips();
  render();
});
$('#q').addEventListener('input', render);

function syncChips() {
  const hiddenCount = Object.values(marks).filter((m) => m.hidden).length;
  document.querySelectorAll('#filters button').forEach((x) => {
    x.classList.toggle('on', x.dataset.f === filter);
    x.setAttribute('aria-pressed', x.dataset.f === filter);
    if (x.dataset.f === 'hidden') x.textContent = `🙈 Hidden${hiddenCount ? ` (${hiddenCount})` : ''}`;
  });
}

async function load() {
  try {
    const res = await fetch(`jobs.json?t=${Date.now()}`);
    data = await res.json();
  } catch {
    $('#updated').textContent = 'Could not load jobs. Check your connection.';
    return;
  }
  $('#updated').textContent = `Updated ${ago(data.updated)} · ${data.jobs.length} jobs`;
  $('#status').innerHTML = Object.entries(data.status || {}).map(([n, s]) =>
    `<li>${s.ok ? '✅' : '<span class="bad">⚠️</span>'} ${esc(n)}: ${s.ok ? `${s.kept} kept / ${s.raw} scanned` : esc(s.error || 'failed')}</li>`).join('');
  syncChips();
  render();
}

load();
window.addEventListener('pagehide', () => store.set('lastVisit', Date.now()));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
