# Rebuilds ../word-tower.html from these sources. Run from this folder:  python3 build.py
# words.b64 is produced by expand.py (needs /usr/share/hunspell/en_US.dic + .aff).
import json, os, base64, re
t = open('template.html').read()
if os.path.exists('words.b64'):
    dict_b64 = open('words.b64').read()
else:  # reuse the dictionary already embedded in the built game
    dict_b64 = re.search(r'<script id="wt-dict" type="text/plain">(.*?)</script>', open('../word-tower.html').read(), re.S).group(1).strip()
cfg = json.dumps(json.load(open('config.json')), indent=1)
t = (t.replace('/*@@CONFIG@@*/', cfg).replace('/*@@BIGRAM@@*/', open('bigram.json').read()).replace('@@DICT@@', dict_b64)
      .replace('/*@@CORE@@*/', open('core.js').read()).replace('/*@@APP@@*/', open('app.js').read()))
open('../word-tower.html', 'w').write(t)
print('built ../word-tower.html', len(t), 'bytes')
