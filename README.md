# Student Job Finder

Scrapes student jobs every 30 minutes and pushes new ones to your phone via [ntfy](https://ntfy.sh). Web app (PWA) works on phone & desktop.

**Rules:** on-site jobs → only **Osijek**. Remote jobs → anywhere. Croatian sources keep all student jobs; international sources keep only **entry-level IT** jobs that are worldwide/EU or English-speaking markets. IT jobs rank first.

## Sources
| Croatia | International remote (IT only) |
|---|---|
| studentski-poslovi.hr (Osijek + rad od kuće) | Remotive, RemoteOK, Arbeitnow |
| moj-posao.net (student/praksa/junior) | Himalayas, Jobicy, WeWorkRemotely |
| LinkedIn public search (Osijek, remote HR, EU/UK remote IT) | |
| **Manual paste-in** — share any FB/Instagram post to your `<topic>-add` ntfy topic | |

## How it runs
GitHub Actions (`.github/workflows/scrape.yml`) → `npm run scrape` → `data/jobs.json` committed → `site/` deployed to GitHub Pages.

## Notifications (ntfy)
- The private topic name is stored in the `NTFY_TOPIC` repo secret (never in the public site/data).
- Phone: install the **ntfy** app → subscribe to the topic. You get a push for every new job + a daily 09:00 reminder to check Student servis Osijek (AAI-login-only ads).
- Paste-in: also subscribe to `<topic>-add`; share a post/link to it (Android share sheet, or type in the app) → it's added to the job list on the next run.

## Local dev
```
npm install
npm run scrape -- --dry   # scrape without notifications / state
npm run dev               # http://localhost:5173
```

## Install on phone
Open the GitHub Pages URL → browser menu → **Add to Home screen**.
