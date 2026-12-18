# Orbital Rings: source

TypeScript source for the game at `/OrbitalRings.html` (a single self-contained file).

```bash
cd orbital-src
npx -p typescript tsc -p .        # compile to build/
node build.mjs                     # joins the modules into OrbitalRings.html
cp OrbitalRings.html ..            # publish to the site root
```

Tests (`test/physics.ts`, `test/harmony.ts`) run with `npx tsx test/physics.ts`.
This folder is not part of the published site; only `OrbitalRings.html` is.
