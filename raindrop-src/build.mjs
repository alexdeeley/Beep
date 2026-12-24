// Run `npm install` here first, then `node build.mjs`. TOOLS can point at another node_modules folder.
import { createRequire } from 'module'; import fs from 'fs'; import path from 'path';
const TOOLS = path.resolve(process.env.TOOLS || 'node_modules'); const r = createRequire(TOOLS + '/'); const es = r('esbuild');
const o = { bundle: true, minify: true, write: false, format: 'iife', target: ['safari15'], nodePaths: [TOOLS] };
const w = (await es.build({ ...o, entryPoints: ['src/worklet.ts'] })).outputFiles[0].text;
const a = (await es.build({ ...o, entryPoints: ['src/app.tsx'], jsx: 'transform', define: { WORKLET_SRC: JSON.stringify(w), 'process.env.NODE_ENV': '"production"' } })).outputFiles[0].text;
const css = (await es.transform(fs.readFileSync('src/style.css', 'utf8'), { loader: 'css', minify: true })).code;
const BACK_CSS = '#beep-back{position:fixed;z-index:50;left:max(10px,env(safe-area-inset-left));top:calc(6px + env(safe-area-inset-top));width:56px;height:56px;display:flex;align-items:center;justify-content:center;border-radius:50%;background:rgba(0,0,0,.72);border:2px solid #fff;color:#fff;font:400 38px/1 system-ui,sans-serif;text-decoration:none;padding-bottom:5px}h1,.read{--bk:0}.read{padding-left:calc(78px + env(safe-area-inset-left))}#beep-back:active{background:#fff;color:#000}#beep-back:focus-visible{outline:4px solid #fff;outline-offset:3px}';
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#000000"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black"><title>Raindrop Machine</title><link rel="icon" href="icon.svg" type="image/svg+xml"><style>${css}${BACK_CSS}</style></head><body><div id="root"></div><a id="beep-back" href="index.html" aria-label="Back to deeley.org">&#8249;</a><script>${a.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
fs.writeFileSync('RaindropMachine.html', html); console.log((html.length / 1024) | 0, 'KB');
