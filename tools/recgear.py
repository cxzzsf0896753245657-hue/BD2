"""推薦裝備：照 BD2 Tactical Compendium（botan14xd/BD2-Overview，MIT／CC BY 4.0）的裝備預設規則，
替每套服裝產生推薦配裝（依敵人攻擊類型選防具），寫進 data/costumes.json 的 rec 欄位。
規則移植自 docs/javascripts/gear-presets/gear-engine.mjs。
"""
import json, re, sys, os
from common import ROOT, RAW, load_json, save_json

SRC = os.path.join(RAW, 'compendium')
P = load_json(os.path.join(SRC, 'gear-presets.json'))
SUM = load_json(os.path.join(SRC, 'character-summary.json'))
GC = load_json(os.path.join(SRC, 'gear-characters.json'))
C = load_json(os.path.join(ROOT, 'data', 'costumes.json'))
G = load_json(os.path.join(ROOT, 'data', 'gear.json'))
CH = load_json(os.path.join(ROOT, 'data', 'characters.json'))

SLOT = {'weapon': 'Weapon', 'armor': 'Armor', 'helmet': 'Helmet', 'accessory': 'Jewelry', 'gloves': 'Gloves'}
KEY = {'atk': 'ATK', 'atkPct': 'ATK%', 'matk': 'MATK', 'matkPct': 'MATK%', 'hp': 'HP', 'hpPct': 'HP%', 'def': 'DEF', 'mres': 'MDEF', 'critDmg': 'CDMG', 'critRate': 'CR'}
LABEL = {'standard': '標準輸出', 'fixed': '固定傷害輸出', 'ownHp': '依自身生命的輸出', 'enemyHp': '依敵人生命的輸出', 'supportStat': '依能力值的輔助', 'minimal': '輔助（裝備影響小）', 'unreviewed': '未評估'}
NOTE = {
    'Fixed damage cannot crit, so there is no reason to invest in Crit DMG.': '固定傷害不會暴擊，不必投資致命傷害。',
    'Accessory is chosen for its HP, not Crit DMG.': '飾品選的是生命，不是致命傷害。',
    "Weapon and gloves are chosen for Crit DMG / Crit Rate, so either damage type's piece works.": '武器與手套看的是致命傷害／致命率，物理或魔法的都可以。',
    'These characters do not scale from ATK or MATK; only Crit DMG adds damage.': '這類角色不吃攻擊或魔攻，只有致命傷害能加傷害。',
    'Armor and helmet have no impact on the build.': '盔甲與頭盔不影響輸出。',
    'Most supports do not scale with gear; their job is to survive. Offensive and defensive gear can be worse than the rest of the team.': '大部分輔助不吃裝備，主要是活下來；攻防裝備可以比隊友差。',
}
BADGE = {'approx': '通用建議', 'niche': '冷門', 'minimal': '影響小', 'none': '未評估'}
REFINE = 24  # 和 UR4 畢業配裝一致（Compendium 的前提是 18 以上）

norm = lambda s: re.sub(r'[^a-z0-9]', '', (s or '').lower())
ours = {norm(c['co'] + c['ch']): c for c in C}
ours_id = {norm(c['id']): c for c in C}

def derive(cs):
    g = cs.get('gear') or {}
    if g.get('scope') == 'pvp': return [{'a': 'unreviewed', 'reason': 'pvp'}]
    if g.get('archetype'):
        arr = g['archetype'] if isinstance(g['archetype'], list) else [g['archetype']]
        st = g.get('stat') if isinstance(g.get('stat'), list) else [g.get('stat')] * len(arr)
        return [{'a': a, 'stat': st[i]} for i, a in enumerate(arr)]
    roles = [r.lower() for r in cs.get('role') or []]
    eff = cs.get('effects') or []
    dps, sup, tank = 'dps' in roles, 'support' in roles, 'tank' in roles
    if dps and (sup or tank): return [{'a': 'unreviewed', 'reason': 'hybrid'}]
    if dps:
        if 'fixedDamage' in eff: return [{'a': 'fixed'}]
        if 'hpScalingDamage' in eff: return [{'a': 'unreviewed', 'reason': 'hp-scaling'}]
        return [{'a': 'standard'}]
    if tank: return [{'a': 'unreviewed', 'reason': 'tank'}]
    return [{'a': 'minimal'}]

def arch_def(name, stat):
    raw = P['archetypes'][name]
    d = {**P['archetypes'][raw['inherits']], **raw} if raw.get('inherits') else dict(raw)
    if d.get('byStat'): d = {**d, **d['byStat'][stat]}
    return d

def tok(key, typ):
    t = P['tokens'].get(key)
    return key if not t else (t.get(typ) if typ else None)

def piece_type(item):
    a = (item.get('attrs') or [None])[0]
    return 'physical' if a == 'def' else 'magic' if a == 'mres' else item.get('type') or 'any'

FAM = {'physical': ['atk', 'atkPct'], 'magic': ['matk', 'matkPct']}
def can_roll(stat, pt):
    if stat in FAM['physical']: return pt in ('physical', 'any')
    if stat in FAM['magic']: return pt in ('magic', 'any')
    return True

def resolve_def(d, enemy, typ):
    ref = (d.get('defense') or {}).get(enemy)
    if not ref: return None
    if ref == '$fixedEnemyRule':
        r = P['fixedEnemyRule']; ref = r.get(typ) if typ and r.get(typ) else r['default']
    return ref if isinstance(ref, list) else [ref]

def build(cs, der, enemy, ex):
    d = arch_def(der['a'], der.get('stat'))
    typ = cs.get('damageType') or {'matk': 'magic', 'atk': 'physical'}.get(der.get('stat'))
    off = (d.get('offense') or {}).get(typ) or (d.get('offense') or {}).get('any') or {}
    sets = resolve_def(d, enemy, typ)
    slots = {s: list(ids) for s, ids in off.items()}
    if sets:
        for s in ('armor', 'helmet'): slots[s] = [i for st in sets for i in P['defenseSets'][st][s]]
    subs = [k for k in (tok(k, typ) for k in d.get('substats') or []) if k]
    pieces = {s: piece_type(P['items'][slots[s][0]]) if slots.get(s) else (typ or 'any') for s in SLOT}
    out = {}
    for s, ids in slots.items():
        it = P['items'][ids[0]]
        out[SLOT[s]] = {'id': it['icon'], 'tier': 'UR4', 'm1': KEY[it['attrs'][0]], 'm2': KEY[it['attrs'][1]] if len(it['attrs']) > 1 else None, 'r': REFINE, 'alt': [P['items'][i]['icon'] for i in ids[1:]]}
    exi = None
    if ex and ex.get('slot'):
        rule = (d.get('exAttrs') or {}).get(ex['slot'])
        attrs = []
        if rule == 'byDefense' and sets and len(sets) == 1:
            iid = P['defenseSets'][sets[0]].get(ex['slot'], [None])[0]
            attrs = P['items'][iid]['attrs'] if iid else []
        elif isinstance(rule, list):
            attrs = [None if k == 'any' else tok(k, typ) for k in rule]
        exi = {'slot': SLOT[ex['slot']], 'id': ex['icon'], 'm2': KEY.get(attrs[1]) if len(attrs) > 1 and attrs[1] else None}
        first = attrs[0] if attrs else None
        pieces[ex['slot']] = ('physical' if first == 'def' else 'magic' if first == 'mres' else (typ or 'physical') if ex['slot'] in ('armor', 'helmet') else 'any' if ex['slot'] == 'accessory' else typ or 'any')
    # 副屬性：每件 3 條，取這件能洗出的最高優先屬性
    if subs and d.get('badge') != 'minimal':
        lst = subs + ['hpPct', 'hp']
        for s in SLOT:
            k = next((x for x in lst if can_roll(x, pieces[s])), None)
            if SLOT[s] in out: out[SLOT[s]]['subs'] = [KEY[k]] * 3
            if exi and exi['slot'] == SLOT[s]: exi['subs'] = [KEY[k]] * 3
    return out, exi, [KEY[k] for k in subs]

for c in C: c.pop('rec', None)  # 每次重算，Compendium 拿掉的服裝也不留舊推薦
n = 0
for cs in SUM:
    c = ours.get(norm(cs['name'])) or ours_id.get(norm(cs['id']))
    if not c: continue
    ex = dict((GC.get(cs['character']) or {}).get('ex') or {})
    chd = CH.get(c['ch']) or next((v for k, v in CH.items() if k.lower() == cs['character'].lower()), {})
    if ex and chd.get('ex'): ex['icon'] = chd['ex']  # 專屬裝備用 BD2DB 的 id（兩邊圖示編號不同）
    recs = []
    for der in derive(cs):
        a = der['a']
        d = P['archetypes'][a]
        r = {'a': a, 'label': LABEL.get(a, a), 'badge': BADGE.get(d.get('badge', 'none'), ''), 'notes': [NOTE.get(x, x) for x in d.get('notes') or []]}
        if der.get('stat'): r['label'] += '（' + {'matk': '魔攻', 'hp': '生命', 'atk': '攻擊'}.get(der['stat'], der['stat']) + '）'
        if der.get('reason'): r['reason'] = {'pvp': '只用在 PvP', 'hybrid': '輸出兼輔助，還沒評估', 'hp-scaling': '依生命計傷，還沒評估', 'tank': '坦克，還沒評估'}.get(der['reason'], der['reason'])
        if a != 'unreviewed':
            r['b'] = {}
            for enemy in ('physical', 'magic'):
                g, exi, subs = build(cs, der, enemy, ex)
                r['b'][enemy] = g
                if exi: r.setdefault('ex', {})[enemy] = exi
                r['subs'] = subs
        recs.append(r)
    c['rec'] = recs
    n += 1

# 推薦配裝去重：很多服裝的配裝一模一樣，配裝本體與分類說明放進 data/rec.json，服裝只存代號
import hashlib
BUILDS, EXS, ARCH = {}, {}, {}
def key_of(table, obj, prefix):
    k = prefix + hashlib.sha1(json.dumps(obj, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:8]
    table[k] = obj; return k
full = {}
for c in C:
    if 'rec' not in c: continue
    full[c['id']] = c['rec']
    out = []
    for r in c['rec']:
        ARCH[r['a']] = {'label': LABEL.get(r['a'], r['a']), 'badge': r['badge'], 'notes': r['notes']}
        x = {'a': r['a']}
        if r['label'] != ARCH[r['a']]['label']: x['label'] = r['label']
        if r.get('reason'): x['reason'] = r['reason']
        if r.get('b'): x['b'] = key_of(BUILDS, r['b'], 'b')
        if r.get('ex'): x['ex'] = key_of(EXS, r['ex'], 'x')
        out.append(x)
    c['rec'] = out
save_json(os.path.join(ROOT, 'data', 'rec.json'), {'arch': ARCH, 'builds': BUILDS, 'ex': EXS})

# 物品名稱確認：推薦裡的裝備 id 都要在 gear.json 裡
ids = {x['id'] for x in G['items']}
bad = sorted({v['id'] for b in BUILDS.values() for g in b.values() for v in g.values() if v['id'] not in ids}
             | {e['id'] for x in EXS.values() for e in x.values() if e['id'] not in ids})
save_json(os.path.join(ROOT, 'data', 'costumes.json'), C)
print(f'recgear: {n} 套服裝有推薦配裝，{len(BUILDS)} 種配裝、{len(EXS)} 種專屬裝備組合；不在裝備資料裡的 id：{bad}')
