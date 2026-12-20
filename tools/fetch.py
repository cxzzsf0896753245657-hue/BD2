"""下載 BD2DB（browndust2-db.souseha.com）需要的資料模組，用 extract.cjs 只「解析」不執行，整理成固定格式放在 raw/。

BD2DB 每次改版檔名雜湊和變數名稱都會變，所以：
- 從首頁的 main-*.js 開始，沿著檔案裡提到的模組名稱往下找（只跟有關的模組）
- 用資料的形狀找變數，不靠變數名稱
"""
import json, os, re, subprocess, sys, urllib.request
from common import RAW, save_json

BASE = 'https://browndust2-db.souseha.com'
HERE = os.path.dirname(os.path.abspath(__file__))
DL = os.path.join(RAW, 'dl')  # 下載的原始 JS（不信任的資料，只解析）
os.makedirs(DL, exist_ok=True)
os.makedirs(os.path.join(RAW, 'eng'), exist_ok=True)

def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'bd2-team-calculator-updater'})
    with urllib.request.urlopen(req, timeout=60) as r: return r.read().decode('utf-8')

# 要的模組（依檔名前綴），以及沿路需要打開找名稱的模組
WANT = ['db-characters', 'db-weapons', 'core', 'frcFiendTemplateConfigs', 'useFrcLegacyStore', 'db-summons', 'db-guildHelpers']
FOLLOW = re.compile(r'^(main|index|BattleEditor|be|loadCharacters|loadWeapons|loadSummons|loadGuildHelpers|GearPicker|PlayerEquipments|FiendSeasonCalculator|FrcIntro|Characters|CharacterDetail)-')
NAME = re.compile(r'["\'/]((?:[A-Za-z][A-Za-z0-9]*-)+[A-Za-z0-9_-]{8})\.js')

html = get(BASE + '/')
start = re.findall(r'/assets/(main-[A-Za-z0-9_-]+)\.js', html) or re.findall(r'/assets/(index-[A-Za-z0-9_-]+)\.js', html)
if not start: sys.exit('找不到 BD2DB 的 main 模組')
seen, queue, found = set(), list(start), {}
while queue and len(seen) < 120:
    n = queue.pop(0)
    if n in seen: continue
    seen.add(n)
    try: src = get(f'{BASE}/assets/{n}.js')
    except Exception as e: print('  略過', n, e); continue
    pre = n.rsplit('-', 1)[0]
    if pre in WANT: found.setdefault(pre, []).append((n, src))
    for m in NAME.findall(src):
        p = m.rsplit('-', 1)[0]
        if m not in seen and (p in WANT or FOLLOW.match(m)): queue.append(m)
print('找到模組', {k: [x[0] for x in v] for k, v in found.items()}, '共打開', len(seen))
miss = [w for w in WANT if w not in found]
if miss: sys.exit('缺少模組：' + '、'.join(miss))

def parse(name, src):
    p = os.path.join(DL, name + '.mjs'); o = os.path.join(DL, name + '.json')
    open(p, 'w', encoding='utf-8').write(src)
    subprocess.run(['node', os.path.join(HERE, 'extract.cjs'), p, o], check=True, cwd=HERE)
    return json.load(open(o, encoding='utf-8'))

def pick(vs, test):
    for v in vs.values():
        try:
            if test(v): return v
        except Exception: pass
    return None

# 角色
V = {}
for n, src in found['db-characters']:
    vs = parse(n, src)
    V['yh'] = V.get('yh') or pick(vs, lambda v: isinstance(v, list) and len(v) > 50 and 'costumes' in v[0] and 'enName' in v[0])
    V['Lh'] = V.get('Lh') or pick(vs, lambda v: isinstance(v, dict) and len(v) > 50 and all(isinstance(x, dict) and 'useEffects' in x for x in list(v.values())[:5]))
    # 各服裝的多語名稱（每套一個物件）→ 英文名稱對照，新服裝的 id 用得到
    V.setdefault('en', {})
    for v in vs.values():
        for x in (v if isinstance(v, list) else [v]):
            if isinstance(x, dict) and x.get('costumeName_en') and x.get('costumeId'): V['en'][x['costumeId']] = x['costumeName_en']
if not V.get('yh') or not V.get('Lh'): sys.exit('角色資料的格式變了，找不到角色清單或戰鬥模型')
save_json(os.path.join(RAW, 'chars.json'), V)

# 裝備
W = None
for n, src in found['db-weapons']:
    vs = parse(n, src)
    W = W or pick(vs, lambda v: isinstance(v, list) and len(v) > 50 and 'weaponId' in v[0] and 'part' in v[0])
if not W: sys.exit('找不到裝備清單')
save_json(os.path.join(RAW, 'weapons.json'), {'Ua': W})
H = None
for n, src in found['core']:
    vs = parse(n, src)
    H = H or pick(vs, lambda v: isinstance(v, list) and {g.get('type') for g in v} >= {'Main', 'Sub', 'Refinements'})
if not H: sys.exit('找不到裝備數值表')
save_json(os.path.join(RAW, 'core.json'), {'H': H})

# 首領範本（兩個模組都整包存，fill2.py 會自己找範本）
F = {}
for n, src in found['frcFiendTemplateConfigs']: F[n] = parse(n, src)
save_json(os.path.join(RAW, 'frc.json'), F)
S = {}
for n, src in found['useFrcLegacyStore']: S[n] = parse(n, src)
save_json(os.path.join(RAW, 'eng', 'store.json'), S)
# 召喚物（各等級數值）與公會盟友（蘭斯洛特）
SU = None
for n, src in found['db-summons']:
    vs = parse(n, src)
    SU = SU or pick(vs, lambda v: isinstance(v, list) and v and 'summonId' in v[0] and isinstance(v[0].get('level'), list))
save_json(os.path.join(RAW, 'summons.json'), SU or [])
GH = None
for n, src in found['db-guildHelpers']:
    vs = parse(n, src)
    GH = GH or pick(vs, lambda v: isinstance(v, list) and v and 'helperId' in v[0] and 'skills' in v[0])
save_json(os.path.join(RAW, 'helpers.json'), GH or [])
print('召喚物', len(SU or []), '公會盟友', len(GH or []))
print('BD2DB：角色', len(V['yh']), '戰鬥模型', len(V['Lh']), '裝備', len(W))
