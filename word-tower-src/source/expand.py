import re, sys, gzip, base64, json, math
aff = open('/usr/share/hunspell/en_US.aff', encoding='utf-8').read().splitlines()
rules = {}  # flag -> (type, cross, [(strip, add, cond_re)])
i = 0
while i < len(aff):
    p = aff[i].split()
    if len(p) == 4 and p[0] in ('PFX','SFX') and p[2] in ('Y','N'):
        typ, flag, cross, n = p[0], p[1], p[2]=='Y', int(p[3])
        lst = []
        for j in range(n):
            q = aff[i+1+j].split()
            strip = '' if q[2]=='0' else q[2]
            add = q[3].split('/')[0]
            add = '' if add=='0' else add
            cond = q[4] if len(q)>4 else '.'
            rx = re.compile(('^'+cond) if typ=='PFX' else (cond+'$'))
            lst.append((strip, add, rx))
        rules[flag] = (typ, cross, lst)
        i += n+1
    else:
        i += 1
def apply_sfx(w, r):
    out=[]
    for strip, add, rx in r[2]:
        if rx.search(w) and (not strip or w.endswith(strip)):
            out.append(w[:len(w)-len(strip)]+add if strip else w+add)
    return out
def apply_pfx(w, r):
    out=[]
    for strip, add, rx in r[2]:
        if rx.search(w) and (not strip or w.startswith(strip)):
            out.append(add+w[len(strip):])
    return out
words=set()
lines=open('/usr/share/hunspell/en_US.dic', encoding='utf-8').read().splitlines()[1:]
for ln in lines:
    if '/' in ln: stem, flags = ln.split('/',1)
    else: stem, flags = ln, ''
    flags = flags.split()[0] if flags else ''
    forms={stem}
    sfx=[f for f in flags if f in rules and rules[f][0]=='SFX']
    pfx=[f for f in flags if f in rules and rules[f][0]=='PFX']
    sforms=[]
    for f in sfx:
        for x in apply_sfx(stem, rules[f]): forms.add(x); sforms.append((x, rules[f][1]))
    for f in pfx:
        r=rules[f]
        for x in apply_pfx(stem, r): forms.add(x)
        if r[1]:
            for s, cross in sforms:
                if cross:
                    for x in apply_pfx(s, r): forms.add(x)
    for w in forms:
        if re.fullmatch(r'[a-z]{3,}', w): words.add(w)   # lowercase only: drops proper nouns, abbreviations, apostrophes
words=sorted(words)
print(len(words), file=sys.stderr)
open('words.txt','w').write('\n'.join(words))
# bigram model for obscurity heuristic
cnt={}
tot={}
for w in words:
    s='^'+w+'$'
    for a,b in zip(s,s[1:]):
        cnt[a+b]=cnt.get(a+b,0)+1; tot[a]=tot.get(a,0)+1
def score(w):
    s='^'+w+'$'; lp=0
    for a,b in zip(s,s[1:]): lp+=math.log((cnt.get(a+b,0)+0.5)/(tot.get(a,0)+13))
    return lp/(len(s)-1)
sc=sorted(score(w) for w in words if len(w)>=4)
thr=sc[int(len(sc)*0.10)]
alpha='^abcdefghijklmnopqrstuvwxyz$'
table={a+b: round(math.log((cnt.get(a+b,0)+0.5)/(tot.get(a,0)+13)),3) for a in alpha[:-1] for b in alpha[1:]}
json.dump({'t':round(thr,4),'b':table}, open('bigram.json','w'), separators=(',',':'))
gz=gzip.compress('\n'.join(words).encode(), 9)
open('words.b64','w').write(base64.b64encode(gz).decode())
print(len(gz), thr, file=sys.stderr)
ex=[w for w in words if len(w)>=5 and score(w)<thr]
import random; random.seed(1); print(random.sample(ex,30), file=sys.stderr)
