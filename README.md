# Student Job Finder

**Automated job radar for students in Osijek, Croatia.** Every 30 minutes it scrapes 9 job sources, filters them with location, work-mode and seniority rules, ranks IT roles first, publishes a mobile-first web app and pushes new jobs to my phone. It runs entirely on GitHub Actions and GitHub Pages, at no cost.

**[Live app →](https://patrick-ivesic.github.io/student-job-finder/)**

[![Tests](https://github.com/patrick-ivesic/student-job-finder/actions/workflows/test.yml/badge.svg)](https://github.com/patrick-ivesic/student-job-finder/actions/workflows/test.yml)
[![Scrape](https://github.com/patrick-ivesic/student-job-finder/actions/workflows/scrape.yml/badge.svg)](https://github.com/patrick-ivesic/student-job-finder/actions/workflows/scrape.yml)
![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)
![Cost](https://img.shields.io/badge/hosting-%240-brightgreen)

<img src="docs/screenshot.png" alt="The app on a phone: job cards with IT, Osijek and Remote tags and Save / Applied / Hide buttons" width="320">

## Why
Student jobs in Osijek are scattered across job boards, LinkedIn, company career pages and Facebook groups, and the good ones go fast. I wanted one list, filtered to what I can actually take, with a ping the moment something new appears.

## Features
- **9 sources:** studentski-poslovi.hr, posao.hr, 13 Osijek company career pages, LinkedIn public search, Remotive, RemoteOK, Arbeitnow, Jobicy, WeWorkRemotely
- **Rule engine:** on-site jobs must be in Osijek; remote jobs can be anywhere; international jobs must be entry-level IT in an open or English-speaking market
- **Work-mode check:** reads each LinkedIn posting and rejects "remote" jobs that are actually hybrid or in-office
- **Ranking:** IT and Croatian jobs first, then by freshness; duplicates removed across sources
- **Push notifications** via [ntfy](https://ntfy.sh): one per new job, held overnight during quiet hours, a daily 09:00 summary, and an alert when a source breaks
- **Paste-in:** share a Facebook/Instagram post to a private ntfy topic and it becomes a job card
- **Job details:** tap a job to expand a short description, pay and job type, read once from the ad's own page (schema.org `JobPosting` data) and cached
- **Company logos:** saved during the scrape (feed logo or the company website's icon) and served with the site, so the app never loads third-party images
- **The app ("Studentski poslovi Osijek"):** Croatian UI with its own identity (Drava-green header, Barlow Condensed headlines, cream paper, white cards with company logos). Combinable filters (e.g. IT + Na daljinu), best-match or newest sort, Spremljeno / Prijavljeno / Skriveno lists per device. Installable PWA that works offline, light and dark

## How it works
```mermaid
flowchart LR
  A[GitHub Actions<br/>every 30 min] --> B[Scrapers<br/>HTML · JSON APIs · RSS]
  B --> C[Classifier<br/>location · work mode · IT · seniority]
  C --> D[Merge + dedupe<br/>with previous run]
  D --> E[(data branch<br/>jobs.json + state)]
  D --> F[GitHub Pages]
  D --> G[ntfy push<br/>new jobs only]
  F --> H[PWA on phone + desktop]
```
No server and no database: GitHub Actions is the scheduler, a `data` branch (one force-pushed commit, so `main` history stays clean) is the datastore, and GitHub Pages is the host.

Every source is isolated: if one fails, the run continues, the app shows which source is down, and its jobs are kept until it recovers.

## Tech
| Part | Stack |
|---|---|
| Scraping | Node.js 22, native `fetch`, [cheerio](https://cheerio.js.org) |
| Classification | Regex rule engine with Croatian + English keywords ([classify.js](scraper/classify.js)) |
| Pipeline | Pure, unit-tested steps: dedupe, merge, quiet hours, push queue, source health ([pipeline.js](scraper/pipeline.js)) |
| Automation | GitHub Actions (cron, data branch, Pages deploy) |
| Frontend | Vanilla JS PWA, no framework or dependencies: service worker, `localStorage`, self-hosted Barlow Condensed (OFL), light/dark |
| Notifications | ntfy.sh JSON publish API |
| Tests | `node:test`, offline parser tests against saved fixtures |

## Project structure
```
scraper/
  index.js          one run: scrape → classify → merge → notify → save (I/O only)
  pipeline.js       pure steps: dedupe, merge with history, quiet hours, push queue, health alerts
  classify.js       location / remote / IT / entry-level rules and scoring
  ntfy.js           push notifications + paste-in inbox
  details.js        job details (summary, pay, type) from each ad's page, fetched once and cached
  logos.js          company logos saved into data/logos (images only, ≤ 80 KB, unused ones pruned)
  companies.json    company career pages to watch
  sources/          one module per group of job sites
site/               the PWA (index.html, app.js, styles.css, sw.js)
test/               unit tests + fixtures (trimmed copies of each site's markup)
data/               jobs.json + scraper state (stored on the `data` branch)
.github/workflows/  scrape.yml (every 30 min), test.yml (every push / PR)
```

## Run locally
```bash
npm install
npm test                  # 40 tests, offline, about 1 s
npm run scrape -- --dry   # scrape once into data/jobs.json, no notifications or state changes
npm run dev               # http://localhost:5173
```

## Testing
- **Rules** ([classify.test.js](test/classify.test.js)): Osijek / remote / hybrid logic, IT and seniority detection, plus a regression test for every false positive found in real scrapes.
- **Pipeline** ([pipeline.test.js](test/pipeline.test.js)): dedupe across boards, history merge and expiry, outage handling, quiet hours, push queue, source-down alerts.
- **Details** ([details.test.js](test/details.test.js)): JSON-LD and meta-description parsing, entity decoding, fetch-once caching and the per-run cap.
- **Parsers** ([sources.test.js](test/sources.test.js)): `fetch` is stubbed with trimmed copies of each site's markup, so a changed selector fails a test instead of silently returning nothing. Also covers LinkedIn's 429 handling and the ntfy paste-in inbox.

## Add a company
Add a line to [scraper/companies.json](scraper/companies.json). Most companies use a hiring platform with a public feed, so only the platform and the account name are needed:
```json
{ "name": "Acme", "website": "acme.hr", "ats": "greenhouse", "slug": "acme" }
```
Supported: `greenhouse`, `lever`, `workable`, `teamtailor`, `recruitee`, `personio`, `smartrecruiters`, `bamboohr`, `talentlyft`, `workday`, plus `odoo`, `radancy` and `headings` for plain HTML careers pages. Set `"allLevels": true` to keep all of a company's Osijek jobs, not only entry-level ones.

## Configuration
| Setting | Where | Default |
|---|---|---|
| `NTFY_TOPIC` | repo secret | none (no pushes) |
| `NOTIFY_QUIET` | repo variable | `22-8` (Zagreb time), `off` to disable |
| `NOTIFY_MODE` | repo variable | `all`, or `it` for IT jobs only |

## What I learned
- Scrapers break and get rate-limited: every source is isolated, failures show in the app, LinkedIn runs at most every 2 hours and stops at the first 429
- Labels on job sites are not reliable, so the posting text is the source of truth, and every misclassified job becomes a regression test
- Keeping the rules as pure functions made the scheduler script small and the logic testable without network access
- A free, serverless setup is enough for a real, always-on product
