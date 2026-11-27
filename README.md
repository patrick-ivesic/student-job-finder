# Student Job Finder

Scrapes student jobs every 30 minutes and pushes new ones to Telegram. Web app (PWA) works on phone & desktop.

**Rules:** on-site jobs → only **Osijek**. Remote jobs → anywhere. Croatian sources keep all student jobs; international sources keep only **entry-level IT** jobs that are worldwide/EU or English-speaking markets. IT jobs rank first.

## Sources
| Croatia | International remote (IT only) |
|---|---|
| studentski-poslovi.hr (Osijek + rad od kuće) | Remotive, RemoteOK, Arbeitnow |
| moj-posao.net (student/praksa/junior) | Himalayas, Jobicy, WeWorkRemotely |
| LinkedIn public search (Osijek, remote HR, EU/UK remote IT) | |
| **Telegram paste-in** — forward any FB/Instagram post to the bot | |

## How it runs
GitHub Actions (`.github/workflows/scrape.yml`) → `npm run scrape` → `data/jobs.json` committed → `site/` deployed to GitHub Pages.

## Telegram setup (one time)
1. In Telegram open **@BotFather** → `/newbot` → copy the token.
2. Send "hi" to your new bot.
3. `$env:TELEGRAM_BOT_TOKEN="<token>"; node scripts/telegram-chat-id.js` → copy the chat ID.
4. Repo → Settings → Secrets and variables → Actions → add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.

## Local dev
```
npm install
npm run scrape -- --dry   # scrape without Telegram / state
npm run dev               # http://localhost:5173
```

## Install on phone
Open the GitHub Pages URL → browser menu → **Add to Home screen**.
