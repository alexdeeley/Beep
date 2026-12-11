// Bundles the worker and the qbit-init script into single files for the Docker image: npm run build:worker
import { build } from 'esbuild';

const common = { bundle: true, platform: 'node', target: 'node22', format: 'esm', sourcemap: false, alias: { '@': '.' }, logLevel: 'info',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } };
await build({ ...common, entryPoints: ['worker/cleanup.ts'], outfile: 'dist-worker/cleanup.js' });
await build({ ...common, entryPoints: ['scripts/qbit-init.ts'], outfile: 'dist-worker/qbit-init.js' });
