# Site audit

Repeatable audit of every page deeley.org publishes. **It only reads; it never changes the site.**

```bash
node site/build.mjs                 # builds the exact files that get deployed into site/dist
node audit/run.mjs                  # opens every page on a phone and a desktop profile (about 25 minutes)
node audit/run.mjs --pages A.html,B.html --merge   # re-test just some pages and merge into results.json
node audit/report.mjs               # writes REPORT.md and inventory.csv from results.json
```

Needs Playwright (`npm i playwright`, or `PW=/path/to/playwright/index.mjs`) and optionally `sharp` (blank-page and change detection).
`instrument.js` is injected into every page to measure real audio output. `decisions.json` holds the curated "families" of near-duplicate pages.
