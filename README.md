# Student Job Finder

**Automated job radar for students in Osijek, Croatia.** Every 30 minutes it scrapes 9 job sources, filters them with location and seniority rules, ranks IT roles first, publishes a mobile-first web app and pushes new jobs to my phone.

**[Live app →](https://patrick-ivesic.github.io/student-job-finder/)**

![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/CI-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)
![Cost](https://img.shields.io/badge/hosting-%240-brightgreen)

## Why
Student jobs in Osijek are scattered across job boards, LinkedIn and Facebook groups, and the good ones go fast. I wanted one list, filtered to what I can actually take, with a ping the moment something new appears.

## Features
- **9 sources:** studentski-poslovi.hr, Osijek company career pages, LinkedIn public search, Remotive, RemoteOK, Arbeitnow, Himalayas, Jobicy, WeWorkRemotely
- **Rule engine:** on-site jobs must be in Osijek; remote jobs can be anywhere; international jobs must be entry-level IT in an open or English-speaking market
- **Work-mode check:** reads each LinkedIn posting and rejects "remote" jobs that are actually hybrid or in-office
- **Ranking:** IT and Croatian jobs first, then by freshness; duplicates removed across sources
- **Push notifications** via [ntfy](https://ntfy.sh), plus a daily 09:00 summary
- **Paste-in:** share a Facebook/Instagram post to a private topic and it becomes a job card
- **PWA:** installable on Android/iOS, works offline, search and filters, saved/applied tracking per device

## How it works
```mermaid
flowchart LR
  A[GitHub Actions<br/>cron every 30 min] --> B[Scrapers<br/>HTML + JSON APIs + RSS]
  B --> C[Classifier<br/>location · work mode · IT · seniority]
  C --> D[Merge + dedupe<br/>data/jobs.json]
  D --> E[Commit to repo]
  D --> F[Deploy to GitHub Pages]
  D --> G[ntfy push<br/>new jobs only]
  F --> H[PWA on phone + desktop]
```
No server and no database: GitHub Actions is the scheduler, the repo is the datastore, GitHub Pages is the host.

## Tech
| Part | Stack |
|---|---|
| Scraping | Node.js 22, native `fetch`, [cheerio](https://cheerio.js.org) |
| Classification | Regex rule engine with Croatian + English keywords ([classify.js](scraper/classify.js)) |
| Automation | GitHub Actions (cron, commit, Pages deploy) |
| Frontend | Vanilla JS PWA, service worker, `localStorage`, light/dark theme |
| Notifications | ntfy.sh JSON publish API |

## Project structure
```
scraper/
  index.js          orchestration: scrape → classify → merge → notify → save
  classify.js       location / remote / IT / entry-level rules and scoring
  ntfy.js           push notifications + paste-in inbox
  sources/          one module per group of job sites
site/               the PWA (index.html, app.js, styles.css, sw.js)
data/               jobs.json + scraper state (stored on the `data` branch, one force-pushed commit)
.github/workflows/  scrape.yml
```

## Run locally
```bash
npm install
npm run scrape -- --dry   # scrape once, no notifications
npm run dev               # http://localhost:5173
```

## What I learned
- Scrapers break and get rate-limited: every source is isolated, failures show in the app, and LinkedIn runs at most every 2 hours with cached verdicts
- Labels on job sites are not reliable, so the posting text is the source of truth
- A free, serverless setup is enough for a real, always-on product
