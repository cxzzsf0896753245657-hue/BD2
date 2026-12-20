import json, re, itertools, collections
from common import RAW
V=json.load(open(f'{RAW}/chars.json',encoding='utf-8'))
TREE={'攻擊力':'atk','魔法力':'matk','生命力':'hp','防禦力':'defP','魔法抵抗':'mresP','致命率':'cr','致命傷害':'cd'}
ST={'HP':'hp','ATK':'atk','HP%':'hpP','ATK%':'atkP','MATK':'matk','MATK%':'matkP','CR':'cr','CDMG':'cd','ADMG':'el','DEF':'defP','DEF%':'defP','MDEF':'mresP','MDEF%':'mresP'}
def sts(l):
  o=collections.Counter()
  for x in l or []: o[ST[x['key']]]+=float(str(x['value']).rstrip('%'))
  return o
def nodes(det):
  out=[]
  for k in 'ABCDE':
    d=det.get(k)
    if not d: continue
    m=re.search(r'([\d.]+)(%?)',d['value']); t=d['title']
    s='el' if t.endswith('屬性傷害') else TREE.get(t)
    if not s: continue
    if s in('atk','matk','hp') and m.group(2): s+='P'
    out.append((k,s,float(m.group(1))))
  return out
res={}; codes=collections.Counter(); fails=[]
for ch in V['yh']:
  for co in ch['costumes']:
    det=(co.get('potential') or {}).get('details') or {}
    ns=nodes(det); b=sts(co['bondingStat']); p=sts(co['permanentStats'])
    tot=b+p
    sols=[]
    for cnt in itertools.product(range(0,9),repeat=len(ns)):
      acc=collections.Counter()
      for (k,s,v),n in zip(ns,cnt): acc[s]+=v*n
      if all(abs(acc[s]-tot[s])<0.06 for s in set(acc)|set(tot)): sols.append(cnt)
    # 共同：哪個字母的總量等於 perm
    pref=(4,2,2,1,2) if str(co['potential'].get('treeCode','')).startswith('3') else (4,4,2,2,2)
    if len(sols)>1 and pref in sols: sols=[pref]
    if len(sols)!=1: fails.append((co['costumeId'],co['costumeName'],len(sols),ns,dict(b),dict(p))); continue
    cnt=sols[0]; permL=[k for (k,s,v),n in zip(ns,cnt) if p.get(s) and abs(v*n-p[s])<0.06]
    res[co['costumeId']]={'code':co['potential'].get('treeCode'),'nodes':[{'k':k,'s':s,'v':v,'n':n,'perm':k in permL} for (k,s,v),n in zip(ns,cnt)]}
    codes[(co['potential'].get('treeCode'),cnt,len(permL))]+=1
print('solved',len(res),'fail',len(fails))
for f in fails[:15]: print(f)
for k,n in codes.most_common(20): print(n,k)
json.dump(res,open(f'{RAW}/trees.json','w',encoding='utf-8'),ensure_ascii=False)
