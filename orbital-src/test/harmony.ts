import {MOVEMENTS,voice,bassNote,clean,ladder,common} from '../src/Harmony';
const N=['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];const nm=(m:number)=>N[m%12]+(Math.floor(m/12)-1);
let moves=0,cnt=0,big=0,worst=99,rub=0;
for(const m of MOVEMENTS){let prev:number[]=[],b=40;console.log('\n'+m.name);
 for(const c of [...m.chords,...m.chords,m.dominant,m.home]){for(const n of [4]){b=bassNote(c.bass,b);const v=voice(c,n,prev,b);
  if(!v.length||!clean(v,b)){console.log('FAIL',c.name);continue}
  if(prev.length)v.forEach((x,i)=>{const d=Math.abs(x-prev[i]);moves+=d;cnt++;big=Math.max(big,d)});prev=v;
  const l=ladder(c,62,91,v);worst=Math.min(worst,l.length);
  for(const x of l)for(const y of l)if([1,13,11].includes(Math.abs(x-y)))rub++;
  if(cnt<400&&m.chords.indexOf(c)>=0)console.log(c.name.padEnd(10),nm(b).padEnd(4),v.map(nm).join(' ').padEnd(20),'melody',c.melody.map(p=>N[p]).join(' '));}
 for(const n of [5]){if(!voice(c,n,prev,b).length)console.log('no 5-voice',c.name)}}}
console.log('avg semitones per voice',(moves/cnt).toFixed(2),'largest leap',big,'fewest melody notes',worst,'semitone rubs in melody sets',rub);
