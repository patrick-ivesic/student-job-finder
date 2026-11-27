// Push notifications via ntfy.sh (free, no account). The topic name is the only "password",
// so it lives in the NTFY_TOPIC repo secret and is never written to the public site/data.
const SERVER = process.env.NTFY_SERVER || 'https://ntfy.sh';
const TOPIC = process.env.NTFY_TOPIC;
const INBOX = TOPIC && `${TOPIC}-add`;   // you publish here (share/paste a post) → becomes a job
export const enabled = Boolean(TOPIC);

export async function send({ title, message, click, tags = [], priority = 3, actions }) {
  const res = await fetch(SERVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: TOPIC, title, message, click, tags, priority, actions }),
  });
  if (!res.ok) throw new Error(`ntfy ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export function jobPush(j) {
  const where = j.remote ? 'Remote' : 'Osijek';
  return {
    title: `${j.it ? '💻 ' : ''}${j.title}`.slice(0, 200),
    message: [j.company, j.location, j.salary && `💶 ${j.salary}`, `via ${j.source}`].filter(Boolean).join(' · '),
    click: j.url,
    tags: [j.it ? 'computer' : 'briefcase', j.remote ? 'earth_africa' : 'round_pushpin', where],
    priority: j.it ? 4 : 3,
    actions: [{ action: 'view', label: 'Open job', url: j.url }],
  };
}

// Messages you send to <topic>-add (ntfy app → share a FB/Instagram post, or type it) → manual jobs.
export async function readInbox(since) {
  const res = await fetch(`${SERVER}/${INBOX}/json?poll=1&since=${since || '12h'}`);
  if (!res.ok) throw new Error(`ntfy inbox ${res.status}`);
  const msgs = (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.event === 'message');
  const jobs = msgs.map((m) => {
    const text = [m.title, m.message].filter(Boolean).join('\n').trim();
    const url = text.match(/https?:\/\/\S+/)?.[0];
    const title = text.replace(/https?:\/\/\S+/g, '').split('\n').map((l) => l.trim()).find(Boolean) || 'Shared job post';
    const low = text.toLowerCase();
    const remote = /remote|online|od kuće|od kuce/.test(low);
    return {
      id: `man-${m.id}`,
      title: title.slice(0, 120),
      company: '',
      location: remote ? 'Remote' : /osijek/.test(low) ? 'Osijek' : '',
      remote,
      url: url || `https://www.google.com/search?q=${encodeURIComponent(title.slice(0, 100))}`,
      description: text.slice(0, 600),
      posted: new Date(m.time * 1000).toISOString(),
      source: 'manual',
      market: 'hr',
    };
  });
  return { jobs, next: msgs.at(-1)?.id || since };
}
