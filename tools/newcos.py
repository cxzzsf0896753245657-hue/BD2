"""BD2DB 有、網站還沒有的服裝：自動建立基本資料（之後 fill.py / fill2.py 會補齊數值、戰鬥模型、潛力樹），並下載頭像。
新角色也會建立角色資料（刻印、覺醒、共同能力值）。
"""
import io, json, os, re, sys, urllib.request
from common import ROOT, RAW, load_json, save_json

V = load_json(os.path.join(RAW, 'chars.json'))
C = load_json(os.path.join(ROOT, 'data', 'costumes.json'))
CH = load_json(os.path.join(ROOT, 'data', 'characters.json'))
have = {(c['zch'], c['zco']) for c in C}
have_cid = {c.get('cid') for c in C}
EN = V.get('en') or {}
EL = {'火': 'Fire', '水': 'Water', '風': 'Wind', '光': 'Light', '暗': 'Dark'}
ST = {'HP': 'hp', 'ATK': 'atk', 'DEF': 'defP', 'ATK%': 'atkP', 'HP%': 'hpP', 'MATK': 'matk', 'MATK%': 'matkP', 'CR': 'cr', 'CDMG': 'cd',
      'ADMG': 'el', 'MDEF': 'mresP', 'DEF%': 'defP', 'MDEF%': 'mresP'}
TGT = {'最前方': 'Front', '跳過': 'Skip', '自己': 'Self', '我方': 'All', '戰場': 'Field'}
num = lambda x: float(x) if re.fullmatch(r'-?\d+(\.\d+)?', str(x).strip().rstrip('%')) else None
slug = lambda s: re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')

def stats(lst):
    o = {}
    for x in lst or []:
        k, v = ST.get(x.get('key')), num(x.get('value'))
        if k and v is not None: o[k] = round(o.get(k, 0) + v, 2)
    return o

def avatar(cid, out):
    """BD2DB 的 256px 服裝圖 → 96px 圓形頭像（和網站其他頭像同樣裁切）"""
    try:
        from PIL import Image, ImageDraw
        req = urllib.request.Request(f'https://image-bd2db.souseha.com/characters/{cid}.webp', headers={'User-Agent': 'bd2-team-calculator-updater'})
        im = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read())).convert('RGBA')
        s = im.width / 256
        im = im.crop(tuple(int(v * s) for v in (70, 35, 220, 185))).resize((96, 96), Image.LANCZOS)
        mask = Image.new('L', (96, 96), 0); ImageDraw.Draw(mask).ellipse((0, 0, 95, 95), fill=255)
        im.putalpha(Image.composite(im.getchannel('A'), mask, mask))
        im.save(out, 'WEBP', quality=88)
        return True
    except Exception as e:
        print('  頭像下載失敗', cid, e); return False

added = []
for ch in V['yh']:
    for co in ch['costumes']:
        if (co['character'], co['costumeName']) in have or co['costumeId'] in have_cid: continue
        en_ch = ch['enName']
        en_co = EN.get(co['costumeId']) or f"Costume {co['costumeCode']}"
        cid = slug(f'{en_ch} {en_co}')
        if any(c['id'] == cid for c in C): cid = slug(co['costumeId'])
        L = (V['Lh'].get(co['costumeId']) or {})
        effs = [(L.get('effects') or {}).get(n) or {} for n in (L.get('useEffects') or {}).get('frc') or []]
        dmg = next((e['damage'] for e in effs if e.get('kind') == 'damage' and (e['damage'].get('value') or e['damage'].get('mainValue'))), None)
        top = co['level'][5] if len(co.get('level') or []) > 5 else {}
        pct, hits = None, 1
        if dmg:
            ref = dmg.get('value') or dmg.get('mainValue')
            pct = num(top.get(ref)) if isinstance(ref, str) else ref
            h = dmg.get('hitCount', 1); hits = int(num(top.get(h)) or 1) if isinstance(h, str) else h
        mag = ch['atkType'] == '魔'
        kind = {'fixed': 'fixed', 'pure': 'pure'}.get((dmg or {}).get('damageType'), 'normal') if dmg else None
        ml = ch['maxlevel']
        img = f'img/{cid}.webp'
        ok = avatar(co['costumeId'], os.path.join(ROOT, img))
        C.append({'id': cid, 'ch': en_ch, 'co': en_co, 'zch': co['character'], 'zco': co['costumeName'], 'el': EL.get(ch['attribute'], 'None'),
                  'dt': 'Magic' if mag else 'Physical', 'role': 'attacker' if dmg else 'buffer', 'sp': None, 'spOpts': [], 'spInferred': False, 'cd': None,
                  'tgt': TGT.get(co.get('target')), 'hits': hits, 'pct': pct, 'scale': ('MATK' if mag else 'ATK') if dmg else None, 'kind': kind,
                  'fx': [], 'pot': [], 'pots': [], 'text': '', 'skill': co.get('skillName'), 'img': img if ok else None,
                  'stats': {'hp': int(num(ml['hp']) or 0), 'atk': None if mag else int(num(ml['atk']) or 0), 'matk': int(num(ml['atk']) or 0) if mag else None,
                            'def': 0, 'mres': 0, 'cr': int(num(ml['cr']) or 0), 'cdmg': int(num(ml['cdmg']) or 0)},
                  'notes': '自動更新建立的新服裝，資料取自 BD2DB 繁中版；定位與目標是自動判斷。', 'missing': [], 'auto': True})
        added.append(f"{co['character']}・{co['costumeName']}（{cid}）")
        if en_ch not in CH:
            CH[en_ch] = {'eng': stats(ch.get('evgraving')), 'awk': stats(ch.get('awakening')), 'perm': {}, 'bond': {}, 'bondCo': en_co,
                         'star': int(ch['star']), 'atkType': 'matk' if mag else 'atk', 'zh': ch['character'], 'ex': ch.get('weapon')}
C.sort(key=lambda c: c['id'])
save_json(os.path.join(ROOT, 'data', 'costumes.json'), C)
save_json(os.path.join(ROOT, 'data', 'characters.json'), CH)
print('newcos: 新增', len(added), '套', '；'.join(added))
open(os.path.join(RAW, 'added.txt'), 'w', encoding='utf-8').write('\n'.join(added))
