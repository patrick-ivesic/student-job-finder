const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT = process.env.TELEGRAM_CHAT_ID;
export const enabled = Boolean(TOKEN && CHAT);

async function api(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`telegram ${method}: ${data.description}`);
  return data.result;
}

export const esc = (s = '') => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export const send = (text) => api('sendMessage', { chat_id: CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true });

export function formatJob(j) {
  const badges = [j.it && '💻 IT', j.remote ? '🌍 Remote' : '📍 Osijek', j.region === 'english' && '🇬🇧/🇺🇸', j.salary && `💶 ${esc(j.salary)}`].filter(Boolean).join('  ');
  return `<b>${esc(j.title)}</b>\n${esc(j.company || '')}${j.location ? ' · ' + esc(j.location) : ''}\n${badges}\n<a href="${esc(j.url)}">Open job</a> · <i>${esc(j.source)}</i>`;
}

// Reads messages sent/forwarded to the bot → manual job entries (paste-in for FB/Instagram posts).
export async function readInbox(offset = 0) {
  const updates = await api('getUpdates', { offset, timeout: 0, allowed_updates: ['message'] });
  const jobs = [];
  let next = offset;
  for (const u of updates) {
    next = Math.max(next, u.update_id + 1);
    const m = u.message;
    if (!m || String(m.chat.id) !== String(CHAT)) continue;
    const text = (m.text || m.caption || '').trim();
    if (!text || text.startsWith('/')) continue;
    const url = text.match(/https?:\/\/\S+/)?.[0];
    const firstLine = text.replace(/https?:\/\/\S+/g, '').split('\n').map((l) => l.trim()).find(Boolean) || 'Job from Telegram';
    const low = text.toLowerCase();
    jobs.push({
      id: `tg-${m.chat.id}-${m.message_id}`,
      title: firstLine.slice(0, 120),
      company: m.forward_origin?.chat?.title || m.forward_origin?.sender_user?.first_name || '',
      location: /remote|online|od kuće|od kuce/.test(low) ? 'Remote' : /osijek/.test(low) ? 'Osijek' : '',
      remote: /remote|online|od kuće|od kuce/.test(low),
      url: url || `https://t.me/`,
      description: text.slice(0, 600),
      posted: new Date(m.date * 1000).toISOString(),
      source: 'telegram',
      market: 'hr',
    });
    await send(`✅ Added: <b>${esc(firstLine.slice(0, 80))}</b>`).catch(() => {});
  }
  return { jobs, next };
}
