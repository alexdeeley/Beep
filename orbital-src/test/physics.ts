import { CFG, SLOT, wrap, difficulty } from '../src/config';
import { RingManager } from '../src/RingManager';
import { BallController } from '../src/BallController';
import { PhysicsEngine } from '../src/PhysicsEngine';
import { Autopilot } from '../src/Autopilot';
function rng(s:number){return()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function run(seed:number, fps:number, mode:string, secs:number, pBase=0, fuseOn=false){
  const r=rng(seed), rings=new RingManager(r), ball=new BallController(r);
  let esc=0,strikes=0,bad=0,leaks=0,reused=0,fuse=0,life=secs; const seen=new Set<number>();
  let bot:Autopilot;
  const ph=new PhysicsEngine(ball,rings,{strike(){strikes++;bot.bounce()},scale(){},escape(g){esc++;fuse=0;bot.escaped();
    if(rings.rings.includes(g)||seen.has(g.serial))reused++; seen.add(g.serial);}});
  bot=new Autopilot(ph,r);
  // instrument: each time the centre crosses the wall radius it must be inside the opening
  const orig=(ph as any).collide.bind(ph); let pd=0, pser=0;
  (ph as any).collide=()=>{const g=rings.rings[0],R=rings.radius(0),d=Math.hypot(ball.x,ball.y)/R;
    if(g.serial===pser&&(pd<1)!==(d<1)&&Math.abs(wrap(Math.atan2(ball.y,ball.x)-g.angle))>g.half+0.02)leaks++;
    orig(); pser=rings.rings[0].serial; pd=Math.hypot(ball.x,ball.y)/rings.radius(0); if(rings.rings.length!==3)bad++; if(!isFinite(ball.x))bad++;};
  const dt=1/fps;
  for(let t=0;t<secs;t+=dt){
    ball.setSpeed(difficulty(pBase+esc).speed); fuse+=dt;
    if(fuseOn&&fuse>difficulty(esc).fuse){life=t;break}
    let f:number|null=null;
    if(mode==='bot')f=bot.steer(3); if(mode==='spin')f=Math.sin(t*.7)*11; if(mode==='good'){(bot as any).patience=1;f=bot.steer(4)}
    ph.advance(dt,f);
  }
  return {esc,strikes,bad,leaks,reused,life};
}
const sum=(a:any[],k:string)=>a.reduce((s,x)=>s+x[k],0);
for(const [m,fps,p] of [['none',60,0],['bot',60,0],['bot',120,0],['bot',20,0],['spin',60,0],['spin',30,150],['bot',30,300]] as any){
  const a=[...Array(12)].map((_,i)=>run(i+1,fps,m,300,p));
  console.log(m,fps+'fps','difficulty+'+p,'escapes/min',(sum(a,'esc')/60).toFixed(1),'strikes',sum(a,'strikes'),'ringcount errors',sum(a,'bad'),'wall leaks',sum(a,'leaks'),'reused',sum(a,'reused'));
}
for(const m of ['none','bot','good']){const a=[...Array(60)].map((_,i)=>run(i+100,60,m,900,0,true));
 const l=a.map(x=>x.esc).sort((x,y)=>x-y);const t=a.map(x=>x.life).sort((x,y)=>x-y);console.log('game',m,'median escapes',l[30],'p10',l[6],'p90',l[54],'median life',t[30].toFixed(0)+'s')}
for(const p of [0,5,10,20,40,80])console.log(p,Object.entries(difficulty(p)).map(([k,v])=>k+' '+(v as number).toFixed(2)).join(' '));
