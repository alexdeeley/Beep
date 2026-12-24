# Raindrop Machine: source

TypeScript/React source for the tool at `/RaindropMachine.html` (one self-contained file: the audio worklet and the app are inlined).

```bash
cd raindrop-src
npm install
node build.mjs            # writes RaindropMachine.html here
cp RaindropMachine.html ..   # publish to the site root
```

The build adds the round back button (top left) and the favicon link, so rebuilds keep them.
This folder is not part of the published site; only `RaindropMachine.html` is.
