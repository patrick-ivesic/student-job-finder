// Usage: send any message to your bot, then run
//   $env:TELEGRAM_BOT_TOKEN="123:abc"; node scripts/telegram-chat-id.js
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) { console.error('Set TELEGRAM_BOT_TOKEN first.'); process.exit(1); }
const r = await (await fetch(`https://api.telegram.org/bot${token}/getUpdates`)).json();
if (!r.ok) { console.error(r.description); process.exit(1); }
const chats = new Map(r.result.filter((u) => u.message).map((u) => [u.message.chat.id, u.message.chat.first_name || u.message.chat.title]));
if (!chats.size) console.log('No messages yet — send "hi" to your bot in Telegram and run again.');
for (const [id, name] of chats) console.log(`Chat ID: ${id}  (${name})`);
