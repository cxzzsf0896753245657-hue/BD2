"""記錄資料更新時間與新增的服裝（網站顯示在資料表上方）。資料沒變就不改，避免每天都產生提交。"""
import datetime, hashlib, json, os
from common import ROOT, RAW, load_json, save_json
FILES = ['costumes', 'characters', 'gear', 'bossSkills', 'bosses', 'modes', 'helpers', 'rec']
h = hashlib.sha256()
for f in FILES: h.update(open(os.path.join(ROOT, 'data', f + '.json'), 'rb').read())
digest = h.hexdigest()[:16]
p = os.path.join(ROOT, 'data', 'meta.json')
old = load_json(p) if os.path.exists(p) else {}
if old.get('hash') == digest: print('meta: 資料沒有變化'); raise SystemExit
af = os.path.join(RAW, 'added.txt')
added = [x for x in open(af, encoding='utf-8').read().splitlines() if x] if os.path.exists(af) else []
today = datetime.date.today().isoformat()
meta = {'updated': today, 'hash': digest, 'costumes': len(load_json(os.path.join(ROOT, 'data', 'costumes.json'))),
        'added': added or old.get('added', []), 'addedOn': today if added else old.get('addedOn')}
save_json(p, meta, pretty=True)
print('meta', meta)
