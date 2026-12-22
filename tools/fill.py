"""用 BD2DB（souseha）的資料把 data/costumes.json 補齊。
souseha 的資料是從它網站的資料模組「解析」出來的（tools/extract.cjs，只讀語法樹，不執行）。
"""
import json, re, sys, copy, os
from common import ROOT, RAW

V = json.load(open(f'{RAW}/chars.json', encoding='utf-8'))
S, SCH = {}, {}
for ch in V['yh']:
    for co in ch['costumes']:
        S[(co['character'], co['costumeName'])] = co
        SCH[co['costumeId']] = ch
C = json.load(open(f'{ROOT}/data/costumes.json', encoding='utf-8'))

num = lambda x: float(x) if re.fullmatch(r'-?\d+(\.\d+)?', str(x).strip()) else None
def intish(x):
    return int(x) if x == int(x) else x

TGT = {'最前方': 'Front', '跳過': 'Skip', '自己': 'Self', '我方': 'All', '戰場': 'Field'}
def lv_values(s):
    out = []
    for L in s['level']:
        out.append({k: intish(num(v)) for k, v in L.items() if (k.startswith('VALUE') or k.startswith('HIT')) and num(v) is not None})
    return out

def dmg_key(s, pct):
    """找技能傷害句子裡的 VALUE"""
    txt = ''.join(s['skill'])
    for m in re.finditer(r'\{(VALUE\d+)\}%(?:的)?(?:攻擊力的|魔法力的)?(?:物理|魔法)?(?:固定|純粹)?傷害', txt):
        return m.group(1)
    return None

RANGE_ZH = '攻擊範圍變更'
report = {'pct': [], 'tgt': 0, 'cd': 0, 'sp': 0, 'stats': [], 'hits': []}

def fill(c, s):
    ch = SCH[s['costumeId']]
    L = s['level']
    lvv = lv_values(s)
    c['lvv'] = lvv
    c['spLv'] = [int(num(x['SP'])) for x in L]
    c['cdLv'] = [int(num(x['CD'])) if num(x.get('CD')) is not None else None for x in L]
    if c['sp'] is None: report['sp'] += 1
    if c['cd'] is None: report['cd'] += 1
    c['sp'], c['cd'] = c['spLv'][5], c['cdLv'][5]
    if not c.get('tgt'):
        c['tgt'] = TGT.get(s['target']); report['tgt'] += 1
    # 傷害倍率對到哪個 VALUE
    top = lvv[5]
    pk = None
    if c['pct'] is not None:
        hit = [k for k, v in top.items() if k.startswith('VALUE') and abs(v - c['pct']) < 0.01]
        dk = dmg_key(s, c['pct'])
        if dk in hit: pk = dk
        elif hit and len(hit) == 1 and str(intish(c['pct'])) not in ''.join(s['skill']).replace('{', ' {'): pk = hit[0]
        elif dk and str(intish(c['pct'])) + '%' not in ''.join(s['skill']):
            report['pct'].append((c['id'], c['pct'], top[dk])); c['pct'] = top[dk]; pk = dk
        elif hit: pk = dk if dk in hit else hit[0]
    c['pk'] = pk
    if 'HIT1' in top and c.get('hits') != top['HIT1']:
        report['hits'].append((c['id'], c.get('hits'), top['HIT1'])); c['hits'] = top['HIT1']
    # 效果數值對到 VALUE（主要目標倍率、條件倍率、增益減益…）
    used = {pk} if pk else set()
    for f in c['fx']:
        f.pop('vk', None)
        if f['v'] is None: continue
        cands = [k for k, v in top.items() if k.startswith('VALUE') and abs(v - f['v']) < 0.01]
        cands = [k for k in cands if k not in used] or cands
        if cands and not (pk in cands and len(cands) == 1 and f['stat'] not in ('MainTargetDmg', 'MainTargetDmgPct', 'ConditionalDmg', 'DmgPctIfDot')):
            f['vk'] = cands[0]; used.add(cands[0])
    mk = next((f['vk'] for f in c['fx'] if f.get('vk') and f['stat'] in ('MainTargetDmg', 'MainTargetDmgPct')), None)
    ck = next((f['vk'] for f in c['fx'] if f.get('vk') and f['stat'] in ('ConditionalDmg', 'DmgPctIfDot')), None)
    # 技能潛能
    pots = []
    for p in s['skillPotential'] or []:
        t = str(p.get('value') or '').strip()
        sw = p.get('switches') or []
        if sw:
            add = [[x['target'], x['value']] for x in sw if x.get('target')]
            k0 = add[0][0] if add else None
            v0 = add[0][1] if add else 0
            t2 = re.sub(r'^\d+(~\d+)?回合期間(\(根據技能等級\))?', '', re.sub(r'[，,].*$', '', t))
            t2 = t2.replace('每次攻擊的', '').replace('技能', '').replace('增加', '+').replace('%', '').replace('++', '+').strip()
            short = (f'傷害+{v0}' if k0 == pk else f'主目標+{v0}' if k0 == mk else f'條件+{v0}' if k0 == ck else t2[:9])
            pots.append({'k': 'val', 'add': add, 't': t, 's': short})
        elif p['type'] == 'Rhombus' or re.search(r'SP消耗(量)?減少', t):
            pots.append({'k': 'sp', 'v': int(re.search(r'\d+', t).group()), 't': t})
        elif p['type'] == 'Cooldown':
            pots.append({'k': 'cd', 'v': int(re.search(r'\d+', t).group()), 't': t.replace(' ', '').replace('次', '回合')})
        elif p['type'] == 'Range':
            pots.append({'k': 'none', 'v': None, 't': RANGE_ZH})
        else:
            pots.append({'k': 'none', 'v': None, 't': '追加效果：' + t if p['type'] == 'Plus' else t})
    c['pots'] = pots
    # 服裝基礎數值 = 角色滿級數值
    ml = ch['maxlevel']; mag = c['dt'] == 'Magic'
    want = {'hp': int(num(ml['hp'])), ('matk' if mag else 'atk'): int(num(ml['atk'])), 'cr': int(num(ml['cr'])), 'cdmg': int(num(ml['cdmg'])),
            'def': int(num(ml['def'])), 'mres': int(num(ml['mr']))}
    for k, v in want.items():
        if c['stats'].get(k) != v:
            report['stats'].append((c['id'], k, c['stats'].get(k), v)); c['stats'][k] = v
    c['bursts'] = [{'lv': b['level'], 'sp': b.get('spCost'), 't': b['value'], 'add': [[x['target'], x['value']] for x in (b.get('switches') or [])]} for b in (s.get('burst') or [])]
    c['missing'] = [m for m, bad in [('傷害倍率', c['pct'] is None and c['role'] == 'attacker' and not any(e.get('k') == 'dmg' for e in c.get('ef') or [])),
                                     ('目標', not c['tgt']), ('自動建立，定位與目標待人工確認', c.get('auto'))] if bad]
    # 網站不再使用的舊欄位
    for k in ('notes', 'text', 'pot', 'bondExact', 'chain', 'spOpts', 'spInferred', 'bond', 'perm'): c.pop(k, None)
    c['src'] = 'https://browndust2-db.souseha.com/tw/characters/' + s['characterId'] + ('' if s['costumeCode'] == ch['originalCostumeCode'] else f"?costume={s['costumeCode']}")
    c['skillTw'] = ''.join(s['skill'])

gone = []
for c in C:
    s_ = S.get((c['zch'], c['zco']))
    if not s_: gone.append(c['id']); continue  # BD2DB 改了名稱或下架：保留舊資料
    fill(c, s_)
if gone: print('BD2DB 找不到這些服裝，沿用舊資料：', gone)

json.dump(C, open(f'{ROOT}/data/costumes.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(json.dumps({k: (v if isinstance(v, int) else len(v)) for k, v in report.items()}, ensure_ascii=False))
for k in ('pct', 'hits', 'stats'):
    for x in report[k][:30]: print(k, x)
print('still missing', [(c['id'], c['missing']) for c in C if c['missing']])
print('no pk but pct', [(c['id'], c['pct']) for c in C if c['pct'] is not None and not c['pk']])
