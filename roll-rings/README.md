# ROLL (roll.deeley.org)

A heavy ball, five rings, one way out. Turn the rings and let gravity do the rest. 30 levels.

The whole game is `public/index.html` (no build, no dependencies). It is served by Cloudflare Workers static assets:

```bash
npm install && npx wrangler dev      # http://localhost:8787
npx wrangler deploy                  # or run "Deploy Cloudflare Workers" → roll in GitHub Actions
```

The multiplayer dice game that used to live at roll.deeley.org is in `../dice` and now runs at dice.deeley.org.
