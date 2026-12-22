"""第二階段資料：潛力樹節點、BD2DB 戰鬥效果模型（ef）、角色星級、裝備資料、首領資料。
souseha 的模組都只「解析」不執行（tools/extract.cjs）。
"""
import json, re, collections, datetime
from common import ROOT, RAW
V = json.load(open(f'{RAW}/chars.json', encoding='utf-8'))
L = V['Lh']
TREES = json.load(open(f'{RAW}/trees.json', encoding='utf-8'))
C = json.load(open(f'{ROOT}/data/costumes.json', encoding='utf-8'))
CH = json.load(open(f'{ROOT}/data/characters.json', encoding='utf-8'))
S = {}
for ch in V['yh']:
    for co in ch['costumes']:
        S[(co['character'], co['costumeName'])] = (co, ch)

num = lambda x: float(x) if re.fullmatch(r'-?\d+(\.\d+)?', str(x).strip()) else None
intish = lambda x: int(x) if float(x) == int(float(x)) else x

def ref(x):
    """數值：VALUEn / HITn 保留成字串讓程式依等級取值，其餘轉成數字"""
    if x is None: return None
    if isinstance(x, (int, float)): return x
    s = str(x).strip()
    if re.fullmatch(r'(VALUE|HIT)\d+', s): return s
    n = num(s)
    return n if n is not None else s

TGT = {'self': 'self', 'all': 'team', 'range': 'team', 'nextAllyAction': 'next', 'front': 'enemy', 'skip': 'enemy', 'none': None}

def cond_of(e):
    c = e.get('condition')
    if not c: return None
    o = {'t': c.get('type') or ('chainOver' if c.get('effectPosition') else None)}
    # 依連鎖數變化的倍率有三種：以下（under）、倍數（multi）、以上（over）
    fn = (e.get('legacy') or {}).get('fnName') or ''
    if e.get('mode') == 'chainBased': o['t'] = {'applyDmg_chainUnder': 'chainUnder', 'applyDmg_chainMulti': 'chainMulti'}.get(fn, 'chainOver')
    for k in ('plusSource', 'plusLevel', 'threshold', 'comparator', 'statusKind', 'dotType', 'sourceScope', 'stackGroupKey', 'minStacks', 'spSource', 'removableOnly'):
        if k in c: o[k] = c[k]
    return o

unknown = collections.Counter()
# 有哪些疊加群組會被其他效果的條件引用（例如斐傑的血氣）
GROUPS = {(e.get('condition') or {}).get('stackGroupKey') for s in L.values() for e in (s.get('effects') or {}).values()} - {None}

def convert(cid):
    s = L.get(cid)
    if not s: return [], ['無戰鬥模型']
    out, notes = [], []
    for name in (s.get('useEffects') or {}).get('frc') or []:
        e = (s.get('effects') or {}).get(name)
        if not e: continue
        k, mode = e['kind'], e.get('mode')
        trig = (e.get('timing') or {}).get('trigger')
        cond = cond_of(e)
        base = {'when': trig}
        if cond: base['cond'] = cond
        if k == 'damage':
            d = e['damage']
            o = dict(base, k='dmg', mode=mode, dt=d.get('damageType', 'normal'), hits=ref(d.get('hitCount', 1)))
            for a, b in (('value', 'v'), ('mainValue', 'main'), ('subValue', 'sub'), ('falseValue', 'fv'), ('trueValue', 'tv'),
                         ('baseValue', 'base'), ('perValue', 'per'), ('max', 'max'), ('stackValue', 'stack'), ('fallbackValue', 'fb'), ('trueDamageType', 'tdt'), ('counterFormulaBase', 'cb')):
                if a in d: o[b] = ref(d[a])
            if d.get('statusKind') == 'dot' or trig == 'turnEndBeforeNextTurn':
                o['dot'] = {'type': d.get('dotType') or 'dot', 'dur': ref(d.get('duration'))}
            if d.get('statusKind') == 'counter': o['counter'] = True
            if d.get('useFiendAtk'): o['cb'] = 'fiendAtk'
            if mode == 'triggered' and not o.get('counter'): o['trig'] = True
            out.append(o)
        elif k == 'modifier':
            m = e['modifier']
            o = dict(base, k='mod', mode=mode, b=m.get('bucket') or ('stat:' + str(m.get('statKey')) if m.get('statKey') else None), role=m.get('role'),
                     dur=ref(m.get('duration')), tgt=TGT.get(e.get('target'), e.get('target')), side=e.get('applyTarget'))
            for a, b in (('value', 'v'), ('falseValue', 'fv'), ('trueValue', 'tv'), ('baseValue', 'base'), ('stackValue', 'stack'), ('max', 'max'),
                         ('atkType', 'atk'), ('vulnerabilityType', 'vt'), ('falseVulnerabilityType', 'fvt'), ('trueVulnerabilityType', 'tvt'), ('stackCount', 'n'),
                         ('stackIncrementSource', 'inc'), ('limitType', 'lim'), ('limitCount', 'limN')):
                if a in m: o[b] = ref(m[a])
            if m.get('statKey'): o['b'] = 'stat:' + m['statKey']
            g = (e.get('appliedState') or {}).get('stackGroupKey')
            if g in GROUPS: o['grp'] = g
            out.append(o)
        elif k == 'resource':
            r = e['resource']
            if r.get('resource') == 'SP':
                o = dict(base, k='sp', op=r.get('operation'), scope=r.get('scope'), side=e.get('applyTarget'), tgt=TGT.get(e.get('target'), e.get('target')))
                for a, b in (('value', 'v'), ('baseValue', 'base'), ('perValue', 'per'), ('duration', 'dur')):
                    if a in r: o[b] = ref(r[a])
                if mode == 'increase': o['mode'] = 'increase'
                out.append(o)
            elif r.get('resource') == 'CD':
                o = dict(base, k='cd', op=r.get('operation'), tgt=TGT.get(e.get('target'), e.get('target')))
                for a2, b2 in (('value', 'v'), ('baseValue', 'base'), ('perValue', 'per')):
                    if a2 in r: o[b2] = ref(r[a2])
                out.append(o)
            else: unknown[('resource', r.get('resource'))] += 1
        elif k == 'remove':
            r = e['remove']
            out.append(dict(base, k='remove', what=r.get('targetKind'), buckets=r.get('buckets'), dots=r.get('dotTypes'), keys=r.get('stateKeys'), side=e.get('applyTarget'), tgt=TGT.get(e.get('target'), e.get('target'))))
        elif k == 'update':
            u = e['update']
            out.append(dict(base, k='extend', v=ref(u.get('value')), scope=u.get('scope'), what=u.get('targetKind')))
        elif k == 'state':
            st = e['state']
            if st.get('stateKey') == 'ChainRetention': out.append(dict(base, k='chainKeep', dur=ref(st.get('duration')), v=ref(st.get('value'))))
            elif e.get('applyTarget') == 'enemy' and (st.get('stateKey') in ('Taunt', 'ConcentratedFire', 'IgnoreEvasionMark') or st.get('debuffKey')):
                out.append(dict(base, k='state', key=st.get('stateKey') or st['debuffKey'], dur=ref(st.get('duration'))))  # 只影響有害效果數量與條件判斷
            elif st.get('stateKey') == 'Nightmare': out.append(dict(base, k='state', key='Nightmare', dur=ref(st.get('duration'))))
            else: unknown[('state', st.get('stateKey'))] += 1
        elif k == 'summon':
            ids = [x['summonId'] for x in (e.get('summon') or {}).get('summons') or [] for _ in range(x.get('count', 1))]
            out.append(dict(base, k='summon', ids=ids))
        else:
            unknown[(k, mode)] += 1
    return out, notes

# ---- 服裝 ----
for c in C:
    if (c['zch'], c['zco']) not in S: continue
    co, ch = S[(c['zch'], c['zco'])]
    t = TREES.get(co['costumeId'])
    if t:
        c['tree'] = [{'k': n['k'], 's': n['s'], 'v': n['v'], 'n': n['n'], 'perm': n['perm']} for n in t['nodes']]
    c['pots'] = [p for p in c['pots'] if p['k'] != 'tree']
    ef, notes = convert(co['costumeId'])
    # 「N 回合期間，每回合結束時恢復 SP」：BD2DB 模型沒有這一項，照技能說明補上
    m = re.search(r'\{(VALUE\d)\}回合期間，每回合結束時，恢復我軍SP\{(VALUE\d)\}', c.get('skillTw') or '')
    if m: ef.append({'when': 'afterAction', 'k': 'sp', 'op': 'plus', 'scope': 'tick', 'tick': m.group(2), 'dur': m.group(1)})
    c['ef'] = ef
    c['efNotes'] = notes
    c['cid'] = co['costumeId']
    for k in ('fx', 'pk', 'kind'): c.pop(k, None)  # 舊的手寫效果資料，模擬改用 ef 之後不再需要

# ---- 召喚物：戰鬥模型＋各等級數值（等級跟召喚者的強化等級）----
import os
SUM = {x['summonId']: x for x in (json.load(open(f'{RAW}/summons.json', encoding='utf-8')) if os.path.exists(f'{RAW}/summons.json') else [])}
def lv_list(levels):
    return [{k: (int(v) if float(v) == int(float(v)) else float(v)) for k, v in L.items() if num(v) is not None and (k.startswith('VALUE') or k.startswith('HIT'))} for L in levels]
for c in C:
    ids = [i for e in c.get('ef') or [] if e['k'] == 'summon' for i in e['ids']]
    c.pop('summons', None)
    if not ids: continue
    out = []
    for sid in dict.fromkeys(ids):
        s = SUM.get(sid); ef, _ = convert(sid)
        if not s or not ef: continue
        L0 = (s.get('level') or [{}])[0]
        out.append({'id': sid, 'n': s['name'], 'ef': ef, 'lvv': lv_list(s['level']), 'sp': int(num(L0.get('SP')) or 0) if L0.get('SP') else None,
                    'cd': int(num(L0.get('CD')) or 0) if L0.get('CD') else None, 'stay': bool(L0.get('SP')), 'count': ids.count(sid), 'pre': '先發制人' in (c.get('skillTw') or '')})
    if out:
        c['summons'] = out

# ---- 公會盟友：蘭斯洛特 ----
HP = f'{RAW}/helpers.json'
helpers = {}
for h in (json.load(open(HP, encoding='utf-8')) if os.path.exists(HP) else []):
    sk = []
    for s in h['skills']:
        ef, _ = convert(s['skillId'])
        sk.append({'id': s['skillId'], 'n': s['skillName'], 't': ''.join(s['skill']), 'ef': ef, 'lvv': lv_list(s['level']),
                   'cd': [int(num(L.get('CD')) or 0) for L in s['level']]})
    helpers[h['helperId']] = {'n': h['name'], 'atk': [int(num(x['atk'])) for x in h['status']], 'skills': sk}
json.dump(helpers, open(f'{ROOT}/data/helpers.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

# ---- 角色：星級、攻擊類型 ----
CST = {'HP': 'hp', 'ATK': 'atk', 'DEF': 'defP', 'ATK%': 'atkP', 'HP%': 'hpP', 'MATK': 'matk', 'MATK%': 'matkP', 'CR': 'cr', 'CDMG': 'cd',
       'ADMG': 'el', 'MDEF': 'mresP', 'DEF%': 'defP', 'MDEF%': 'mresP'}
def cstats(lst):
    o = {}
    for x in lst or []:
        k, v = CST.get(x.get('key')), num(str(x.get('value')).rstrip('%'))
        if k and v is not None: o[k] = intish(round(o.get(k, 0) + v, 2))
    return o
for ch in V['yh']:
    if ch['enName'] in CH:
        # 刻印、覺醒每次都跟 BD2DB 同步；共同能力值與羈絆已改由潛力樹節點計算，舊欄位拿掉
        CH[ch['enName']]['eng'] = cstats(ch.get('evgraving'))
        CH[ch['enName']]['awk'] = cstats(ch.get('awakening'))
        for k in ('perm', 'bond', 'bondCo'): CH[ch['enName']].pop(k, None)
        CH[ch['enName']]['star'] = int(ch['star'])
        CH[ch['enName']]['atkType'] = 'matk' if ch['atkType'] == '魔' else 'atk'
        CH[ch['enName']]['zh'] = ch['character']
        CH[ch['enName']]['ex'] = ch.get('weapon')

json.dump(C, open(f'{ROOT}/data/costumes.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
json.dump(CH, open(f'{ROOT}/data/characters.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

# ---- 裝備 ----
W = json.load(open(f'{RAW}/weapons.json', encoding='utf-8'))['Ua']
core = json.load(open(f'{RAW}/core.json', encoding='utf-8'))
tables = {g['type']: {r['tier']: {k: num(str(v).rstrip('%')) for k, v in r.items() if k not in ('type', 'tier') and num(str(v).rstrip('%')) is not None} for r in g['list']} for g in core['H']}
KEY = {'攻擊力': 'ATK', '魔法力': 'MATK', '生命力': 'HP', '防禦力': 'DEF', '魔法抵抗': 'MDEF', '致命率': 'CR', '致命傷害': 'CDMG'}
def opts(s):
    out = []
    for part in [p.strip() for p in (s or '').split('/') if p.strip()]:
        m = re.match(r'(\S+)\s*\{([A-Z%]+)\}', part)
        if m: out.append(m.group(2))
    return out
items = []
for w in W:
    items.append({'id': w['weaponId'], 'n': w['name'], 'ch': w['characterId'] or None, 'cat': w['category'], 'tier': w['tier'], 'part': w['part'], 'st': w['substatType'],
                  'm1': opts(w['firstAbility']), 'm2': opts(w['secondAbility']), 'ex': (opts(w['extraAbility']) or [None])[0]})
gear = {'items': items, 'main': tables['Main'], 'sub': tables['Sub'], 'extra': tables['Extra'], 'refine': tables['Refinements'],
        'subKeys': {'atk': ['CDMG', 'ATK%', 'ATK', 'HP%', 'HP', 'DEF', 'MDEF', 'CR'], 'matk': ['CDMG', 'MATK%', 'MATK', 'HP%', 'HP', 'DEF', 'MDEF', 'CR'],
                    'jewelry': ['CDMG', 'ATK%', 'ATK', 'MATK%', 'MATK', 'HP%', 'HP', 'DEF', 'MDEF', 'CR']},
        'source': 'BD2DB 繁中版（browndust2-db.souseha.com）裝備資料與數值表整理'}
json.dump(gear, open(f'{ROOT}/data/gear.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

# ---- 首領（BD2DB 首領範本）----
F = json.load(open(f'{RAW}/frc.json', encoding='utf-8')); ST = json.load(open(f'{RAW}/eng/store.json', encoding='utf-8'))
temps = {}
def walk(v):
    if isinstance(v, dict):
        if 'environment' in v and 'localizedName' in v and isinstance(v.get('source'), dict):
            s = v['source']; temps.setdefault((s.get('kind'), s.get('huntId') or s.get('groupId')), v); return
        for x in v.values(): walk(x)
    elif isinstance(v, list):
        for x in v: walk(x)
walk(F); walk(ST)
EL = {'火': 'Fire', '水': 'Water', '風': 'Wind', '光': 'Light', '暗': 'Dark', '無': 'None'}
bosses = []
for (kind, gid), t in sorted(temps.items(), key=lambda x: (x[0][0], x[0][1] or 0)):
    e = t['environment']; f = e['fiend']
    presets = []
    for p in t.get('statePresets') or []:
        presets.append({'id': p['customStateId'], 'title': p.get('customStateTitle'), 'type': p.get('stateType'), 'b': p.get('buffKey') or p.get('stateKey'),
                        'v': p.get('value'), 'dur': p.get('remainingDuration'), 'atk': p.get('atkType'), 'vt': p.get('vulnerabilityType')})
    skills = [{'code': s.get('code'), 'name': s.get('localizedName', {}).get('zh-TW'), 'desc': s.get('localizedDescription', {}).get('zh-TW'), 'id': s.get('skillId')} for s in t.get('skills') or []]
    # 狀態預設的標題對應到技能名稱
    for p in presets:
        m = re.search(r'skill-(\d+)', p['title'] or '')
        if m:
            sk = next((s for s in skills if s['id'] and s['id'].endswith('skill-' + m.group(1))), None)
            if sk: p['skill'] = sk['name']
    bosses.append({'kind': kind, 'id': gid, 'name': t['localizedName'].get('zh-TW'), 'en': t['localizedName'].get('en'), 'el': EL.get(f.get('attribute'), 'None'),
                   'atk': f.get('atkType'), 'res': f.get('elementResistance') or 0, 'imm': [k for k, v in (f.get('immunity') or {}).items() if v],
                   'lv': [[x['level'], x['baseStats']['HP']] for x in t.get('levels') or []], 'def': max([x['baseStats'].get('DEF', 0) for x in t.get('levels') or []] or [0]), 'mdef': max([x['baseStats'].get('MDEF', 0) for x in t.get('levels') or []] or [0]),
                   'wp': sorted({c['weakPointBonus'] for c in e['envCells'] if c.get('weakPointBonus')}), 'sp': e.get('spSetting'), 'skills': skills, 'presets': presets})
json.dump(bosses, open(f'{ROOT}/data/bossSkills.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
# 魔物討伐各期對應到首領範本（依英文名稱）
B = json.load(open(f'{ROOT}/data/bosses.json', encoding='utf-8'))
base = lambda n: re.sub(r'\s*\(.*\)$', '', n or '').strip().lower()
for b in B:
    b.pop('tpl', None)
    m = next((x for x in bosses if x['kind'] == 'monster-hunt' and base(x['en']) == base(b['name']) and x['el'] == b['el']), None)
    if m: b['tpl'] = m['id']
json.dump(B, open(f'{ROOT}/data/bosses.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('boss tpl map', [(b['season'], b.get('tpl')) for b in B if b.get('tpl')])

print('unknown kinds', unknown.most_common(20))
print('costumes with ef', sum(1 for c in C if c['ef']), 'with tree', sum(1 for c in C if c.get('tree')))
print('ef kinds', collections.Counter(e['k'] for c in C for e in c['ef']))
print('cond types', collections.Counter((e.get('cond') or {}).get('t') for c in C for e in c['ef'] if e.get('cond')))
print('mod buckets', collections.Counter((e['b'], e['role'], e['tgt']) for c in C for e in c['ef'] if e['k'] == 'mod').most_common(40))
print('bosses', [(b['kind'], b['id'], b['name'], len(b['presets'])) for b in bosses])
print('gear items', len(items))
