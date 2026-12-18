// Joins the compiled modules into one self-contained HTML file. Needs only TypeScript: `npx tsc -p . ; node build.mjs`
// Writes OrbitalRings.html here; copy it to the site root (the repo's orbital-src/README.md has the one-liner).
import fs from 'node:fs';
const order=['config','RingManager','BallController','PhysicsEngine','Autopilot','GestureController','Haptics','Harmony','AudioMixer','Voices','GenerativeMusicEngine','ParticleSystem','Renderer','UIController','GameEngine','main'];
const names=new Map();let out='';
for(const f of order){const s=fs.readFileSync(`build/${f}.js`,'utf8').replace(/^import .*?;\s*$/gm,'').replace(/^export \{\};?$/gm,'').replace(/^export /gm,'');
 for(const m of s.matchAll(/^(?:const|let|class|function) (\w+)/gm)){if(names.has(m[1]))throw Error(`"${m[1]}" is in both ${names.get(m[1])} and ${f}`);names.set(m[1],f)}
 out+=`\n// ---- ${f} ----\n${s}`}
fs.writeFileSync('OrbitalRings.html',fs.readFileSync('src/index.html','utf8').replace('/*GAME*/',()=>`(()=>{'use strict';${out}\n})();`));
console.log('OrbitalRings.html',(fs.statSync('OrbitalRings.html').size/1024).toFixed(0)+' KB');
