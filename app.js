{
const EL = {Fire:'火', Water:'水', Wind:'風', Light:'光', Dark:'暗', None:'無'};
const ROLE = {attacker:'輸出', buffer:'增益', debuffer:'減益', healer:'治療', tank:'坦克', summoner:'召喚', utility:'輔助'};
const STAT = {'ATK%':'攻擊%', 'MATK%':'魔攻%', 'ATK%/MATK%':'攻擊/魔攻%', 'CritRate%':'暴擊率', 'CritDmg%':'暴擊傷害', 'DmgUp%':'增傷', 'PropDmg%':'屬性傷害',
  'ChainDmg%':'連鎖增傷', 'ChainAdd':'連鎖強化', 'Vuln%':'易傷', 'DEFdown%':'減防', 'MRESdown%':'減魔防', 'SP':'回 SP', 'SPcostReduce':'SP 消耗減少'};
// 計算依據裡「未計入」清單用的中文名稱
const FX_ZH = {...STAT, ConditionalDmg:'條件成立時的高倍率', DmgPctIfDot:'敵人有持續傷害時的高倍率', 'DmgPerTarget%':'依目標數增傷', BonusDmgPerDebuff:'依敵人減益數追加傷害',
  PureDmg:'條件成立時改為純粹傷害', Dot:'持續傷害', 'DotDmgUp%':'持續傷害增加', CollisionDmg:'碰撞傷害', DmgPerBuff:'依增益數追加傷害', EnergyGuardDmg:'能量護盾傷害',
  'BasicAtkDmgUp%':'普攻增傷', Summon:'召喚', ConcentratedFire:'集火', 'ATKdown%':'降低敵人攻擊', 'MATKdown%':'降低敵人魔攻', Heal:'治療', Shield:'護盾', Barrier:'屏障'};
// 會影響傷害、但目前估算沒有算進去的效果
const DMG_UNCOUNTED = new Set(['DmgPerTarget%', 'BonusDmgPerDebuff', 'PureDmg', 'Dot', 'DotDmgUp%', 'CollisionDmg', 'DmgPerBuff', 'EnergyGuardDmg', 'BasicAtkDmgUp%']);
const TGT = {Front:'前排', Skip:'跳躍', Self:'自身', All:'全體', Vault:'後排', Field:'全場'};
const SCALE = {HP:'依生命', enemyHP:'依敵人生命', fixed:'固定傷害', damageReceived:'依承受傷害'};
const BEATS = {Fire:'Wind', Wind:'Water', Water:'Fire', Light:'Dark', Dark:'Light'};
const MODE_NAME = {fh:'魔物討伐', event:'活動', castle:'惡魔城', guild:'公會聯合戰', arena:'黃金競技場', custom:'自訂'};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $ = id => document.getElementById(id);
const fmt = n => n >= 1e8 ? (n/1e8).toFixed(2)+' 億' : n >= 1e4 ? (n/1e4).toFixed(1)+' 萬' : Math.round(n).toLocaleString();
const elChip = e => `<span class="el ${esc(e || 'None')}">${esc(EL[e] || e || '無')}</span>`;
const nameOf = c => `${c.zch || c.ch}・${c.zco || c.co}`;
const EL_ORDER = ['Fire', 'Water', 'Wind', 'Light', 'Dark'];
const coll = new Intl.Collator('zh-Hant-TW');
const elRank = e => { const i = EL_ORDER.indexOf(e); return i < 0 ? 9 : i };
const byElName = (a, b) => elRank(a.el) - elRank(b.el) || coll.compare(a.zch || a.ch, b.zch || b.ch) || coll.compare(a.zco || a.co, b.zco || b.co);
const av = (c, cls = '') => c.img ? `<img class="av ${cls}" src="${esc(c.img)}" alt="" loading="lazy" title="${esc(nameOf(c))}">` : `<span class="av ${cls}" title="沒有頭像"></span>`;

let C = [], B = [], M = {}, CH = {}, byId = {};
const store = {get(k, d){try{const v = localStorage.getItem('bd2t.'+k); return v ? JSON.parse(v) : d}catch{return d}},
  set(k, v){try{localStorage.setItem('bd2t.'+k, JSON.stringify(v))}catch{}}};
let owned = new Set(store.get('owned', []));
/* 強化等級與潛能：build.co[服裝 id] = {lv, p:[三個技能潛能]}，build.ch[角色] = {eng, awk, perm, bond} */
let build = store.get('build', {co:{}, ch:{}}); build.co ||= {}; build.ch ||= {};
/* build.lv[角色] = 等級（預設 100）；build.gear[角色] = 五件裝備；build.tree[服裝 id] = 潛力樹各節點開啟數 */
build.lv ||= {}; build.gear ||= {}; build.tree ||= {};
const saveBuild = () => store.set('build', build);
const coB = c => build.co[c.id] || {lv:5, p:[true, true, true, true]};
const chB = c => build.ch[c.ch] || {eng:false, awk:false, perm:false, bond:false};
const CH_PARTS = [['eng', '刻印'], ['awk', '覺醒']];
let G = {items:[], main:{}, sub:{}, extra:{}, refine:{}, subKeys:{}}, BS = [], HELP = {};
const SLOTS = ['Weapon', 'Armor', 'Helmet', 'Jewelry', 'Gloves'];
const SLOT_ZH = {Weapon:'武器', Armor:'盔甲', Helmet:'頭盔', Jewelry:'飾品', Gloves:'手套'};
const GKEY = {ATK:'atk', 'ATK%':'atkP', MATK:'matk', 'MATK%':'matkP', HP:'hp', 'HP%':'hpP', CR:'cr', CDMG:'cd', DEF:'defP', MDEF:'mresP'};
const GKEY_ZH = {ATK:'攻擊', 'ATK%':'攻擊%', MATK:'魔攻', 'MATK%':'魔攻%', HP:'生命', 'HP%':'生命%', CR:'致命率', CDMG:'致命傷害', DEF:'防禦', MDEF:'魔防'};
const TIERS = ['UR4', 'UR3', 'UR2', 'UR1', 'SR4', 'SR3', 'SR2', 'SR1', 'R4', 'R3', 'R2', 'R1'];
const chType = ch => CH[ch]?.atkType || 'atk';
const lvOf = ch => Math.max(1, Math.min(100, +build.lv[ch] || 100));
// 一件裝備的能力值（照 BD2DB 的裝備公式：主屬性＋精煉 ×（分數＋6）、副屬性依等級固定值、專屬裝備另有額外屬性）
function pieceStats(slot, s, ch, add){
  const it = G.items.find(x => x.id === s.id); if(!it) return;
  const tier = it.cat === 'Exclusive' ? (s.tier === 'EX SR' ? 'EX SR' : 'EX UR') : (s.tier || it.tier);
  const main = G.main[tier] || {}, ref = G.refine[tier] || {}, sub = G.sub[tier] || {};
  const r = Math.max(0, Math.min(24, +s.r || 0));
  const refine = k => { const v = (ref[k] || 0) * (r + 6); return k === 'ATK' || k === 'MATK' ? Math.floor(v) : v };
  if(it.ex){ const xt = (CH[ch]?.star || 5) + (tier === 'EX SR' ? 'SR' : 'UR'); add(it.ex, G.extra[xt]?.[it.ex] || 0) }
  const m1 = it.m1.includes(s.m1) ? s.m1 : it.m1[0];
  if(m1) add(m1, (main[m1] || 0) + refine(m1));
  if(it.m2.length){ const m2 = it.m2.includes(s.m2) ? s.m2 : it.m2[0]; add(m2, (main[m2] || 0) + refine(m2)) }
  for(const k of (s.subs || [])) if(k) add(k, sub[k] || 0);
}
// 沒設定裝備的角色用的「UR4 畢業」預設：精煉 24、副屬性致命傷害／攻擊%／致命率
function presetGear(ch){
  const t = chType(ch), P = t === 'matk' ? 'MATK%' : 'ATK%', F = t === 'matk' ? 'MATK' : 'ATK';
  const find = (part, m2) => G.items.find(x => x.cat === 'UR' && x.part === part && (part === 'Jewelry' || x.st === t) && x.m2.includes(m2));
  const want = {Weapon:find('Weapon', P), Armor:find('Armor', 'HP%'), Helmet:find('Helmet', 'HP%'), Jewelry:find('Jewelry', 'CDMG'), Gloves:find('Gloves', P)};
  const m2 = {Weapon:P, Armor:'HP%', Helmet:'HP%', Jewelry:'CDMG', Gloves:P};
  return Object.fromEntries(SLOTS.map(k => [k, want[k] ? {id:want[k].id, tier:'UR4', m1:want[k].m1[0], m2:m2[k], r:24, subs:['CDMG', P, 'CR']} : null]));
}
// 推薦配裝（BD2 Tactical Compendium 的裝備預設，精煉 24、副屬性每件 3 條同一種）
// 每套服裝有一到多個推薦；enemy＝物理/魔法首領（決定防具），withEx＝把專屬裝備換上去
const recsOf = c => (c?.rec || []).filter(r => r.b);
function recCostume(ch){
  const list = C.filter(c => c.ch === ch && recsOf(c).length);
  return list.find(c => owned.has(c.id)) || list[0] || null;
}
function recGear(ch, cid, ri, enemy, withEx){
  const c = cid ? byId[cid] : recCostume(ch), r = recsOf(c)[+ri || 0]; if(!r) return null;
  const b = r.b[enemy] || r.b.physical, g = {};
  for(const slot of SLOTS) if(b[slot]) g[slot] = {id:b[slot].id, tier:'UR4', m1:b[slot].m1, m2:b[slot].m2 || undefined, r:b[slot].r, subs:(b[slot].subs || []).slice()};
  const x = withEx && r.ex && (r.ex[enemy] || r.ex.physical);
  if(x){ const it = G.items.find(i => i.id === x.id); if(it) g[x.slot] = {id:x.id, tier:'EX UR', m1:it.m1[0], m2:x.m2 || it.m2[0], r:24, subs:(x.subs || []).slice()} }
  return g;
}
const enemyOf = cfg => cfg.bossAtk === 'MATK' ? 'magic' : 'physical';
function gearOf(ch, cfg){
  if(cfg.noGear) return {g:{}, src:'none'};
  const g = build.gear[ch];
  if(g && SLOTS.some(k => g[k]?.id)) return {g, src:'custom'};
  if(cfg.gearDef === 'none') return {g:{}, src:'none'};
  // 推薦沒列的部位（輔助的推薦常只有武器、手套）用 UR4 畢業配裝補上
  if(cfg.gearDef === 'rec' || cfg.gearDef === 'recEx'){ const r = recGear(ch, null, 0, enemyOf(cfg), cfg.gearDef === 'recEx'); if(r) return {g:{...presetGear(ch), ...r}, src:'rec'} }
  return {g:presetGear(ch), src:'preset'};
}
function gearStats(ch, cfg){
  const o = {}, {g} = gearOf(ch, cfg);
  const add = (k, v) => { const kk = GKEY[k]; if(kk) o[kk] = (o[kk] || 0) + v };
  for(const slot of SLOTS) if(g[slot]?.id) pieceStats(slot, g[slot], ch, add);
  return o;
}
// 潛力樹：每個節點開了幾個（預設全開）；共同能力值（perm）套在角色所有服裝，其餘只套在這套服裝
const treeN = (c, node) => { const t = build.tree[c.id]; const v = t && t[node.k] != null ? +t[node.k] : node.n; return Math.max(0, Math.min(node.n, v)) };
function treeStats(c, perm){
  const o = {};
  for(const nd of c.tree || []) if(!!nd.perm === perm){ const n = treeN(c, nd); if(n) o[nd.s] = (o[nd.s] || 0) + nd.v * n }
  return o;
}
function permStats(ch, cfg){
  const o = {};
  for(const c of C) if(c.ch === ch && (cfg.all || owned.has(c.id) || !owned.size)) for(const [k, v] of Object.entries(treeStats(c, true))) o[k] = (o[k] || 0) + v;
  return o;
}
// +0～+5 技能倍率：以 +5 為 1。依 BD2DB 兩套服裝的實測值推得（+3 只降 SP，傷害與 +2 相同）
const DMG_LV = [0.46, 0.62, 0.755, 0.755, 0.89, 1];
// 沒有各等級資料時才用的備用比例（目前每套服裝都有 BD2DB 各等級數值）
const FX_LV = [0.6, 0.7, 0.8, 0.8, 0.9, 1];
const STAT_ZH = {atk:'攻擊', atkP:'攻擊', matk:'魔攻', matkP:'魔攻', hp:'生命', hpP:'生命', def:'防禦', defP:'防禦', mres:'魔防', mresP:'魔防', cr:'暴擊率', cd:'暴擊傷害'};
function statText(o, el){
  return Object.entries(o || {}).map(([k, v]) => k === 'el' ? `${EL[el] || ''}屬性傷害 +${v}%` : `${STAT_ZH[k] || k} +${v}${/P$/.test(k) || k === 'cr' || k === 'cd' ? '%' : ''}`).join('、');
}
const potShort = p => p.s ? p.s : p.k === 'tree' ? '能力值' : p.k === 'dmg' ? `傷害+${p.v}` : p.k === 'pctAdd' ? `倍率+${p.v}` : p.k === 'ratio' ? '倍率↑' : p.k === 'sp' ? `SP-${p.v}` : p.k === 'cd' ? `冷卻-${p.v}` : p.k === 'cond' ? `條件+${p.v}` : p.t.replace(/[（(].*$/, '').replace(/ ?\+.*$/, '').slice(0, 4);
// 依強化等級與潛能算出這套服裝實際上場的數值
function derive(c, cfg){
  const b = coB(c), lv = Math.max(0, Math.min(5, +b.lv || 0));
  const on = (c.pots || []).map((p, i) => b.p[i] !== false ? p : null).filter(Boolean);
  const chs = chB(c), cp = CH[c.ch] || {};
  // 羈絆潛能用這套服裝自己的數值；其他角色潛能（刻印、覺醒、常駐）是角色共用的
  const part = k => k === 'bond' && c.bond ? c.bond : cp[k];
  const bondT = treeStats(c, false), permT = permStats(c.ch, cfg), gear = gearStats(c.ch, cfg);
  const sum = k => CH_PARTS.reduce((s, [pt]) => s + (chs[pt] && part(pt) ? (part(pt)[k] || 0) : 0), 0) + (bondT[k] || 0) + (permT[k] || 0) + (gear[k] || 0);
  const mag = c.dt === 'Magic';
  const lvScale = lvOf(c.ch) / 100;
  const base = ((c.stats && (mag ? c.stats.matk : c.stats.atk)) || 0) * lvScale;
  const atk = (base + sum(mag ? 'matk' : 'atk')) * (1 + sum(mag ? 'matkP' : 'atkP') / 100);
  const hp = ((c.stats?.hp || 0) * lvScale + sum('hp')) * (1 + sum('hpP') / 100);
  // 這個強化等級的技能數值（BD2DB 各等級實際數值），再加上開啟的技能潛能
  const vals = c.lvv ? {...c.lvv[lv]} : null;
  if(vals) for(const p of on) if(p.k === 'val') for(const [k, v] of p.add) vals[k] = (vals[k] || 0) + v;
  const fx = c.fx.map(f => f.v == null ? f
    : vals && f.vk && vals[f.vk] != null ? {...f, v: vals[f.vk]}
    : vals || lv === 5 || /^SP|ChainAdd/.test(f.stat) ? f : {...f, v: Math.round(f.v * FX_LV[lv] * 10) / 10});
  let pct = c.pct, pctNote = '';
  if(pct != null){
    if(vals){ if(c.pk && vals[c.pk] != null) pct = vals[c.pk] }
    else { pct = pct * DMG_LV[lv]; for(const p of on){ if(p.k === 'dmg' || p.k === 'pctAdd' || (p.k === 'cond' && cfg.cond)) pct += p.v } for(const p of on){ if(p.k === 'ratio') pct *= p.v } }
    // 首領戰只有一個敵人，就是「主要目標」：有主要目標倍率的技能一律用那個倍率
    const mt = Math.max(0, ...fx.filter(f => (f.stat === 'MainTargetDmgPct' || f.stat === 'MainTargetDmg') && f.v != null).map(f => f.v));
    if(mt > pct){ pct = mt; pctNote = '主要目標倍率' }
    // 「若敵人有某狀態則改為更高倍率」：勾選「計入有條件的效果」時才用
    const cv = cfg.cond ? Math.max(0, ...fx.filter(f => (f.stat === 'ConditionalDmg' || f.stat === 'DmgPctIfDot') && f.v != null).map(f => f.v)) : 0;
    if(cv > pct){ pct = cv; pctNote = '條件成立時的倍率' }
    pct = Math.round(pct * 10) / 10;
  }
  let sp = c.sp, spEst = c.sp == null || c.spInferred;
  if(c.spLv){ sp = Math.max(0, c.spLv[lv] - on.filter(p => p.k === 'sp').reduce((s, p) => s + p.v, 0)); spEst = false }
  const cd0 = c.cdLv ? c.cdLv[lv] : c.cd;
  const cd = cd0 == null ? null : Math.max(0, cd0 - on.filter(p => p.k === 'cd').reduce((s, p) => s + p.v, 0));
  // 爆發：設定的階段（沒設定過、又不是自己的服裝時用最高階段）；每一階段把數值加上去
  const own = owned.has(c.id);
  const bu = !cfg.burst ? 0 : Math.min((c.bursts || []).length, b.bu != null ? +b.bu : (own ? 0 : (c.bursts || []).length));
  const valsB = [];
  if(vals){ let cur = {...vals}; valsB.push(cur); for(let k = 0; k < bu; k++){ cur = {...cur}; for(const [kk, v] of c.bursts[k].add) cur[kk] = (cur[kk] || 0) + v; valsB.push(cur) } }
  const plusPot = on.some(p => /^追加效果/.test(p.t || ''));
  const dealer = (c.ef || []).some(e => e.k === 'dmg');
  const regen = (c.ef || []).some(e => e.k === 'sp');
  return {...c, pct, sp, spOpts:null, spInferred:spEst, cd, fx, lv, _base:c, _atk:atk, _hp:hp,
    _cr:(c.stats?.cr || 0) + sum('cr'), _cd:(c.stats?.cdmg || 0) + sum('cd'), _cdmg:(c.stats?.cdmg || 0) + sum('cd'), _prop:sum('el'), _admg:sum('el'),
    _pots:on, _pctNote:pctNote, _valsB:valsB.length ? valsB : [{}], _burstMax:bu, _plusPot:plusPot, _ord:regen && !dealer ? 0 : dealer ? 2 : 1, _gear:gear, _lvScale:lvScale};
}

const SETTINGS = ['mode','boss','ev','tower','gboss','cuEl','aSize','sAll','sBorrow','sCond','sBurst','sTurns','sGearDef','sWp','sLance','sLanceT','sSpAuto','sSP','sRec','sMax','sSize','sDef','sAdvP','sDis'];

function readSettings(){
  const v = id => {const e = $(id); return e.type === 'checkbox' ? e.checked : e.value};
  return Object.fromEntries(SETTINGS.map(k => [k, v(k)]));
}
function saveSettings(){store.set('settings', readSettings())}
function loadSettings(){
  const s = store.get('settings', null); if(!s) return;
  for(const k of SETTINGS){const e = $(k); if(!e || s[k] === undefined) continue;
    if(e.type === 'checkbox') e.checked = s[k];
    else if(e.tagName === 'SELECT'){ if([...e.options].some(o => o.value === String(s[k]))) e.value = s[k] }
    else if(k !== 'mode' || MODE_NAME[s[k]]) e.value = s[k]}
}

/* ---------- 惡魔城：塔與樓層 ---------- */
const TOWERS = [
  {id:'p1', name:'傲慢之塔 1 樓', req:{Fire:4}, pickEl:true},
  {id:'p2', name:'傲慢之塔 2 樓', req:{Light:4}, pickEl:true, def:75},
  {id:'p3', name:'傲慢之塔 3 樓', req:{Water:4}, pickEl:true},
  {id:'p4', name:'傲慢之塔 4 樓', req:{Light:4}, pickEl:true},
  {id:'p5', name:'傲慢之塔 5 樓', req:{Wind:3}, pickEl:true},
  {id:'p6', name:'傲慢之塔 6 樓', req:{Light:2, Dark:2}, pickEl:true},
  {id:'desire', name:'慾望之塔（每 10 層換屬性）', pickEl:true},
  {id:'wrath', name:'憤怒之塔（敵人免疫物理）', only:'Magic'},
  {id:'jealousy', name:'嫉妒之塔（敵人免疫魔法）', only:'Physical'},
];
const MON = {Jan:1, Feb:2, Mar:3, Apr:4, May:5, Jun:6, Jul:7, Aug:8, Sep:9, Oct:10, Nov:11, Dec:12};
const zhDates = t => String(t || '').replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d+)/g, (_, m, d) => `${MON[m]}月${d}日`).replace(/(\d+月)(\d+)-(\d+)/g, '$1$2～$3日').replace(/Invasion/g, '入侵戰').replace(/Boss/g, '首領戰').replace(/UTC/g, '（世界標準時間）');
const noEn = t => String(t || '').replace(/「[A-Za-z][^」]*」/g, '');
const guildName = (g, i) => g.zh && !/簡中|未確認/.test(g.zh) ? g.zh : `${g.name.replace(/\s*\(.*\)$/, '')}（英文名）`;
const reqText = req => Object.entries(req).map(([e, n]) => `${EL[e]}屬性至少 ${n} 名`).join('、');

/* ---------- 計算引擎 ---------- */
function elemMult(atkEl, defEl, cfg){
  if(!defEl || defEl === 'None') return 1;
  if(BEATS[atkEl] === defEl) return cfg.adv;
  if(BEATS[defEl] === atkEl) return cfg.dis;
  return 1;
}
function usable(f, cfg){return f.v != null && (!f.cond || cfg.cond)}
function spCost(c, cfg){
  if(cfg.spInf) return 0;
  if(c.sp != null) return c.sp;
  if(c.spOpts && c.spOpts.length) return Math.min(...c.spOpts);
  return cfg.defSp;
}
function hasDmg(c){return c.pct != null && c.pct > 0 && ['ATK','MATK','HP','enemyHP','fixed'].includes(c.scale || (c.dt === 'Magic' ? 'MATK' : 'ATK'))}
function deals(c, cfg){return hasDmg(c) && (!cfg.only || c.dt === cfg.only)}
function supportValue(c, cfg){
  let v = 0;
  for(const f of c.fx){
    if(!usable(f, cfg)) continue;
    if(f.scope === 'team' && /ATK%|MATK%|CritRate|CritDmg|DmgUp|PropDmg|ChainDmg|ChainAdd|SPcost/.test(f.stat)) v += f.v * (f.stat === 'ChainAdd' ? 60 : f.stat === 'SPcostReduce' ? (cfg.spInf ? 0 : 80) : 1);
    if(f.scope === 'team' && f.stat === 'SP' && !cfg.spInf) v += f.v * 40;
    if(f.scope === 'enemy' && /Vuln|DEFdown|MRESdown|ChainDmg/.test(f.stat)) v += f.v;
  }
  return v;
}
function order(team, cfg){
  const sp = c => c.fx.some(f => f.stat === 'SP' && f.scope === 'team' && !f.cond) ? 1 : 0;
  const sup = team.filter(c => !deals(c, cfg)).sort((a, b) => sp(b) - sp(a));
  const atk = team.filter(c => deals(c, cfg)).sort((a, b) => (a._solo || 0) - (b._solo || 0));
  return [...sup, ...atk];
}
function evaluate(team, cfg, detail){
  const seq = order(team, cfg);
  const st = {ATK:0, MATK:0, cr:0, cd:0, up:0, prop:0, chainDmg:0, chainAdd:0, spRed:0, vuln:{general:0, physical:0, magic:0}, vprop:{}, defDown:0, mresDown:0, chains:0};
  let sp = cfg.sp, total = 0, spUsed = 0, spGain = 0, maxOne = 0;
  const rows = [], skipped = [], uncounted = [];
  for(const c of seq){
    const cost = Math.max(0, spCost(c, cfg) - st.spRed);
    if(cost > sp) return null;
    sp -= cost; spUsed += cost;
    const self = {ATK:0, MATK:0, cr:0, cd:0, up:0, prop:0, chainDmg:0, chainAdd:0};
    for(const f of c.fx){
      if(f.v == null) continue;
      if(detail && DMG_UNCOUNTED.has(f.stat) && (!f.cond || cfg.cond)) uncounted.push(`${c.zch || c.ch}・${FX_ZH[f.stat] || f.stat}`);
      if(f.cond && !cfg.cond){ if(detail && !/^MainTarget/.test(f.stat)) skipped.push(`${c.zch || c.ch}・${FX_ZH[f.stat] || f.stat} ${f.v}`); continue }
      const tgt = f.scope === 'self' ? self : f.scope === 'team' ? st : null;
      if(!tgt) continue;
      switch(f.stat){
        case 'ATK%': tgt.ATK += f.v; break;
        case 'MATK%': tgt.MATK += f.v; break;
        case 'ATK%/MATK%': tgt.ATK += f.v; tgt.MATK += f.v; break;
        case 'CritRate%': tgt.cr += f.v; break;
        case 'CritDmg%': tgt.cd += f.v; break;
        case 'DmgUp%': tgt.up += f.v; break;
        case 'PropDmg%': tgt.prop += f.v; break;
        case 'ChainDmg%': tgt.chainDmg += f.v; break;
        case 'ChainAdd': tgt.chainAdd += f.v; break;
        case 'SPcostReduce': if(tgt === st && !cfg.spInf) st.spRed += f.v; break;
      }
    }
    let dmg = 0, parts = null;
    if(deals(c, cfg)){
      const scale = c.scale || (c.dt === 'Magic' ? 'MATK' : 'ATK');
      const fixed = c.kind === 'fixed' || c.kind === 'consumed' || scale === 'fixed';
      const pure = c.kind === 'pure';
      const base = scale === 'HP' ? Math.min(c._hp ?? cfg.hp, 50000) : scale === 'enemyHP' ? 50000 : (c._atk ?? cfg.atk);
      const buf = (scale === 'ATK' || scale === 'MATK' || scale === 'fixed') ? (c.dt === 'Magic' ? st.MATK + self.MATK : st.ATK + self.ATK) : 0;
      const cr = Math.min(100, (c._cr ?? cfg.cr) + st.cr + self.cr) / 100;
      const crit = fixed ? 1 : 1 + cr * ((c._cd ?? cfg.cd) + st.cd + self.cd) / 100;
      const hits = Math.max(1, c.hits || 1);
      const per = 1 + st.chainAdd + self.chainAdd;
      const step = 0.10 + (st.chainDmg + self.chainDmg) / 100;
      let chainSum = 0;
      for(let h = 0; h < hits; h++){ chainSum += 1 + step * Math.min(100, st.chains + h * per) }
      const vt = c.dt === 'Magic' ? 'magic' : 'physical';
      const vuln = fixed ? 0 : st.vuln.general + st.vuln[vt] + (st.vprop[c.el] || 0) + (st.vprop.any || 0);
      const up = 1 + (vuln + st.up + self.up) / 100;
      const prop = 1 + (st.prop + self.prop + (c._prop || 0)) / 100;
      const defv = c.dt === 'Magic' ? cfg.def - st.mresDown : cfg.def - st.defDown;
      const def = (fixed || pure) ? 1 : 1 - Math.max(-100, Math.min(90, defv)) / 100;
      const em = elemMult(c.el, cfg.enemy, cfg);
      dmg = base * c.pct / 100 * (1 + buf / 100) * crit * chainSum * up * prop * def * em;
      st.chains = Math.min(100, st.chains + hits * per);
      if(dmg > maxOne) maxOne = dmg;
      if(detail) parts = {base, pct:c.pct, hits, buf, crit, chain: chainSum / hits, up, prop, def, em, fixed, scale};
    }
    for(const f of c.fx){
      if(!usable(f, cfg) || f.scope !== 'enemy') continue;
      if(f.stat === 'Vuln%'){
        const sub = String(f.sub || 'general').toLowerCase();
        const m = sub.match(/property\(?(\w+)?/);
        if(m){ const e = m[1] ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : 'any'; st.vprop[e] = (st.vprop[e] || 0) + f.v }
        else if(sub.startsWith('phys')) st.vuln.physical += f.v;
        else if(sub.startsWith('mag')) st.vuln.magic += f.v;
        else if(/dot|summon|bleed|burn|poison|barrier|guard|accel|augment/.test(sub)) { if(detail) skipped.push(`${c.zch || c.ch}・${sub} 易傷（本版不算）`) }
        else st.vuln.general += f.v;
      }
      if(f.stat === 'DEFdown%') st.defDown += f.v;
      if(f.stat === 'MRESdown%') st.mresDown += f.v;
      if(f.stat === 'ChainDmg%') st.chainDmg += f.v;
    }
    if(!cfg.spInf) for(const f of c.fx) if(usable(f, cfg) && f.scope === 'team' && f.stat === 'SP'){ sp += f.v; spGain += f.v }
    total += dmg;
    if(detail) rows.push({c, cost, dmg, parts});
  }
  return detail ? {total, rows, spUsed, spGain, skipped, uncounted, seq, maxOne} : total;
}
function solve(cfg, pool){
  // 候選數依人數調整，讓組合數維持在幾十萬以內
  const [na, ns] = cfg.size <= 5 ? [20, 18] : cfg.size <= 7 ? [12, 10] : cfg.size <= 9 ? [11, 9] : [11, 8];
  const reqE = cfg.req ? Object.entries(cfg.req) : [];
  const cand = new Set();
  // 依某組設定排出單人輸出與輔助價值，從一批服裝裡挑候選：前 nd 名輸出＋前 nsup 名輔助，再補足屬性條件需要的
  // 排名用逐回合模擬：單人輸出＝自己打幾回合；輔助價值＝加進「最強 3 名輸出」後多出的傷害
  const simDeals = (c, k) => ((c.ef || []).some(e => e.k === 'dmg') || (c.summons || []).some(s => s.ef.some(e => e.k === 'dmg'))) && (!k.only || c.dt === k.only);
  const rank = k => {
    const kk = {...k, bossOn:k.bossOn || []};
    const solo = new Map(pool.map(c => [c, SIM.simulate([c], kk) || 0]));
    for(const c of pool) c._solo = solo.get(c);
    const ref = [];
    for(const c of pool.filter(c => simDeals(c, k)).sort((a, b) => solo.get(b) - solo.get(a))){ if(ref.length >= 3) break; if(!ref.some(r => r.ch === c.ch)) ref.push(c) }
    const base = ref.length ? SIM.simulate(ref, kk) : 0;
    const sv = new Map(pool.map(c => [c, ref.includes(c) || (!cfg.sameCh && ref.some(r => r.ch === c.ch)) ? supportValue(c, k) : Math.max(0, SIM.simulate([...ref, c], kk) - base - (simDeals(c, k) ? solo.get(c) : 0))]));
    return (src, nd, nsup, perEl) => {
      const dealers = src.filter(c => simDeals(c, k)).sort((a, b) => solo.get(b) - solo.get(a));
      const topD = dealers.slice(0, nd);
      const sups = src.filter(c => !topD.includes(c) && sv.get(c) > 0).sort((a, b) => sv.get(b) - sv.get(a));
      topD.forEach(c => cand.add(c)); sups.slice(0, nsup).forEach(c => cand.add(c));
      for(const [e] of reqE){
        dealers.filter(c => c.el === e).slice(0, perEl[0]).forEach(c => cand.add(c));
        sups.filter(c => c.el === e).slice(0, perEl[1]).forEach(c => cand.add(c));
        src.filter(c => c.el === e && !cand.has(c)).slice(0, perEl[2]).forEach(c => cand.add(c));
      }
    };
  };
  const shortlist = (addFrom, nd, nsup) => {
    if(cfg.borrow){
      // 借用模式：主力從已擁有的挑，再加少量最強的借用候選（每隊最多借 2 名）
      addFrom(pool.filter(c => owned.has(c.id)), nd, nsup, [6, 4, 2]);
      addFrom(pool.filter(c => !owned.has(c.id)), 5, 3, [2, 1, 0]);
    } else addFrom(pool, nd, nsup, [6, 4, 2]);
  };
  shortlist(rank(cfg), na, ns);
  // 計入條件效果時，排名會變；把不計條件時的前段班也放進候選，免得好隊伍被擠掉
  if(cfg.cond) shortlist(rank({...cfg, cond:false}), na, ns);
  for(const c of pool) c._solo = SIM.simulate([c], cfg) || 0;
  const list = [...cand];
  const cnt = Object.fromEntries(reqE.map(([e]) => [e, 0]));
  const distinct = cfg.sameCh ? list.length : new Set(list.map(c => c.ch)).size;
  let size = Math.min(cfg.size, distinct);
  const best = [], keep = cfg.turns > 1 || cfg.bossOn?.length || cfg.burst ? 300 : 60;
  const push = (score, team) => {
    if(best.length >= keep && score <= best[best.length - 1][0]) return;
    best.push([score, team.slice()]); best.sort((a, b) => b[0] - a[0]); if(best.length > keep) best.pop();
  };
  const pick = []; let borrowed = 0;
  const deficit = () => reqE.reduce((s, [e, n]) => s + Math.max(0, n - cnt[e]), 0);
  const rec = (start) => {
    if(reqE.length && deficit() > size - pick.length) return;
    if(pick.length === size){ const s = evaluate(pick, cfg); if(s != null) push(s, pick); return }
    if(list.length - start < size - pick.length) return;
    for(let i = start; i < list.length; i++){
      const c = list[i];
      if(!cfg.sameCh && pick.some(p => p.ch === c.ch)) continue;
      const b = cfg.borrow && !owned.has(c.id) ? 1 : 0;
      if(b && borrowed >= 2) continue;
      pick.push(c); borrowed += b; if(c.el in cnt) cnt[c.el]++;
      rec(i + 1);
      pick.pop(); borrowed -= b; if(c.el in cnt) cnt[c.el]--;
    }
  };
  while(size > 0){ rec(0); if(best.length || reqE.length) break; size-- }
  // 另外用逐回合模擬做集束搜尋（一次加一人、每步留最好的 40 組），補上簡化公式可能漏掉的隊伍
  const beam = beamSearch(list, size, cfg, reqE);
  const seen = new Set(), pool2 = [];
  for(const team of [...best.map(([, t]) => t), ...beam]){ const key = team.map(c => c.id).sort().join('|'); if(!seen.has(key)){ seen.add(key); pool2.push(team) } }
  // 逐回合模擬（冷卻、SP、持續傷害、爆發、首領狀態、召喚物）重新排名
  const sim = pool2.map(team => [SIM.simulate(team, cfg), team]).sort((a, b) => b[0] - a[0]).slice(0, 5);
  return {best:sim, candCount: list.length, size, screened:pool2.length};
}
function beamSearch(list, size, cfg, reqE){
  const W = 40;
  let beam = [[]];
  for(let step = 0; step < size; step++){
    const next = new Map();
    for(const team of beam){
      const borrowed = team.filter(c => cfg.borrow && !owned.has(c.id)).length;
      for(const c of list){
        if(team.includes(c)) continue;
        if(!cfg.sameCh && team.some(p => p.ch === c.ch)) continue;
        if(cfg.borrow && !owned.has(c.id) && borrowed >= 2) continue;
        const t2 = [...team, c];
        if(reqE.length){ const left = size - t2.length; const def = reqE.reduce((s, [e, n]) => s + Math.max(0, n - t2.filter(x => x.el === e).length), 0); if(def > left) continue }
        const key = t2.map(x => x.id).sort().join('|');
        if(next.has(key)) continue;
        next.set(key, [SIM.simulate(t2, cfg), t2]);
      }
    }
    beam = [...next.values()].sort((a, b) => b[0] - a[0]).slice(0, W).map(x => x[1]);
    if(!beam.length) return [];
  }
  return beam;
}

/* ---------- 關卡 ---------- */
function guildBosses(){ return (M.guild?.stages || []).slice().reverse() }
function stageNow(){
  const s = readSettings();
  const m = MODE_NAME[s.mode] ? s.mode : 'fh';
  const st = {mode:m, name:'', el:'None', sub:'', lines:[], size:Math.max(1, Math.min(5, +s.sSize || 5)), pickEl:false};
  if(m === 'fh' || m === 'event'){
    const b = B.find(x => String(x.season) === (m === 'fh' ? s.boss : s.ev)) || B[B.length - 1];
    st.boss = b; st.el = b.el; st.tpl = b.tpl != null ? BS.find(x => x.kind === 'monster-hunt' && x.id === b.tpl) : null;
    st.name = m === 'event' ? `第 ${b.season} 期活動` : `魔物討伐第 ${b.season} 期首領`;
    st.sub = `${b.start} 開始${b.rerun ? '・復刻' : ''}${b.start > new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) ? '・即將開始' : ''}`;
    if(b.atk){ st.lines.push(`首領用${b.atk === 'MATK' ? '魔法' : '物理'}攻擊。`); st.bossAtk = b.atk }
    if(m === 'event') st.lines.push('活動的一般關卡與挑戰關卡敵人沒有公開資料，這裡用該期活動魔物討伐首領計算；要打一般關卡可改用「自訂」選敵人屬性。');
  } else if(m === 'castle'){
    const t = TOWERS.find(x => x.id === s.tower) || TOWERS[0];
    st.tower = t; st.name = t.name; st.pickEl = !!t.pickEl; st.el = t.pickEl ? s.cuEl : 'None';
    if(t.req){ st.req = t.req;
      const need = Object.values(t.req).reduce((a, b) => a + b, 0);
      if(st.size < need){ st.lines.push(`這層至少要 ${need} 人才能符合屬性條件，所以用 ${need} 人計算（你設定的是 ${st.size} 人）。`); st.size = need }
      st.lines.push(`計分條件：${reqText(t.req)}，排隊伍時一定會符合。`); st.sub = '傲慢之塔每場依屬性人數與 1／3／5 回合內獲勝加分'; }
    if(t.only){ st.only = t.only; st.lines.push(`只計算${t.only === 'Magic' ? '魔法' : '物理'}輸出，另一種傷害視為 0。`); st.sub = '100 層，每 10 層有環境效果'; }
    if(t.id === 'desire') st.sub = '250 層，151 層起需要屬性加成';
    if(t.pickEl) st.lines.push('這座塔的敵人屬性沒有公開資料，請在上方自選（預設無屬性）。');
    if(t.def) st.lines.push(`攻略提到這層敵人防禦約 ${t.def}%，計算時會用 ${t.def}% 取代你的防禦設定。`);
  } else if(m === 'guild'){
    const list = guildBosses(); const g = list[+s.gboss] || list[0];
    st.size = 7; st.borrow = s.sBorrow;
    if(g){ st.name = guildName(g, list.indexOf(g)); st.el = g.element || 'None'; st.sub = zhDates(g.dates)
      st.tpl = BS.find(x => x.kind === 'guild-raid-boss' && x.en === g.name) || null;
      if(g.atkType){ const mg = /^(Magic|MATK)$/i.test(g.atkType); st.lines.push(`首領用${mg ? '魔法' : '物理'}攻擊。`); st.bossAtk = mg ? 'MATK' : 'ATK' }
      if(g.elementResistance && !st.tpl){ st.lines.push(`首領有 ${g.elementResistance}% 屬性抗性（遊戲資料）。`); st.res = g.elementResistance } }
    st.lines.push('7 人隊伍，計分＝每級 500＋回合獎勵（80 − 3×(回合−1)）＋支援獎勵（不借 4、借 1 名 3、借 2 名 0）。');
    st.lines.push('排名看設定回合數內的總傷害；蘭斯洛特與首領 HP 沒有計算。');
  } else if(m === 'arena'){
    st.size = Math.max(3, Math.min(11, +s.aSize || 5)); st.spInf = true; st.sameCh = true; st.el = 'None';
    // 黃金競技場：不吃裝備、技能沒有冷卻、第 5 回合起死亡時間技能停用（只算前 4 回合）
    st.noGear = true; st.noCd = true; st.maxTurns = 4;
    st.lines.push('競技場不吃裝備、技能沒有冷卻；第 5 回合起技能停用，最多算 4 回合。');
    st.name = '黃金競技場'; st.sub = '每週一季的自動 PvP';
    st.lines.push('技能不耗 SP、沒有冷卻、裝備不生效，同角色不同服裝可同時上場；計算以無屬性、不受 SP 限制的首輪傷害排名。');
    st.lines.push('每季的 Cost 上限與服裝 Cost 表沒有公開資料，這裡沒有套用；結果只看輸出，沒有考慮生存與對手隊伍。');
  } else {
    st.name = '自訂敵人'; st.pickEl = true; st.el = s.cuEl; st.sub = '自己選敵人屬性';
  }
  return st;
}
function cfgNow(){
  const s = readSettings(), n = k => +s[k];
  const st = stageNow();
  const tsp = s.sSpAuto && st.tpl?.sp ? st.tpl.sp : null;
  const bossOn = bossPresets(st).filter(p => p.on);
  return {sp:tsp ? tsp.start : n('sSP'), spRec:tsp ? tsp.recover : n('sRec'), maxSp:tsp ? (tsp.maxSp || 0) : n('sMax'), size:st.size,
    atk:0, hp:0, cr:0, cd:0, def: st.tower?.def ?? n('sDef'), adv:1 + n('sAdvP') / 100, advP:n('sAdvP'), dis:n('sDis'), defSp:4,
    turns:Math.max(1, Math.min(st.maxTurns || 20, n('sTurns') || 1)), burst:s.sBurst, gearDef:st.noGear ? 'none' : s.sGearDef, noGear:!!st.noGear, noCd:!!st.noCd, wp:st.tpl ? n('sWp') : 0, res:st.tpl?.res ?? st.res ?? 0, bossAtk:st.tpl?.atk || st.bossAtk, bossOn,
    helper:st.mode === 'guild' && n('sLance') > 0 && HELP.Lancelot ? {lv:n('sLance'), from:Math.max(1, n('sLanceT') || 1), data:HELP.Lancelot} : null,
    cond:s.sCond, all:s.sAll, enemy:st.el, req:st.req, only:st.only, spInf:!!st.spInf, sameCh:!!st.sameCh, borrow:!!st.borrow, mode:st.mode, st};
}
const BOSS_ZH = {all:'', physical:'物理', magic:'魔法', fire:'火屬性', water:'水屬性', wind:'風屬性', light:'光屬性', dark:'暗屬性'};
function presetLabel(p){
  const d = p.dur > 0 && p.dur < 99 ? `（${p.dur} 回合）` : '';
  const who = p.skill ? `${p.skill}：` : '';
  switch(p.b){
    case 'Barrier': return `${who}首領 ${p.v}% 防護罩，我方傷害減少${d}`;
    case 'DMG': return p.type === 'Debuff' ? `${who}首領受到${BOSS_ZH[String(p.vt || 'all').toLowerCase()] ?? ''}傷害 +${p.v}%${d}` : null;
    case 'DamageImmune': return `${who}有持續傷害時，首領不受${p.atk === 'MATK' ? '魔法' : '物理'}傷害${d}`;
    case 'ChainDMG': return p.type === 'Debuff' ? `${who}首領受到的連鎖傷害 +${p.v}%${d}` : `${who}我方連鎖傷害 +${p.v}%${d}`;
    case 'ATK%': case 'MATK%': return `${who}我方${p.b === 'ATK%' ? '攻擊' : '魔攻'} ${p.type === 'Debuff' ? '−' : '+'}${p.v}%${d}`;
    case 'CDMG': return `${who}我方致命傷害 +${p.v}%${d}`;
    case 'ADMG': return `${who}我方屬性傷害 +${p.v}%${d}`;
    case 'CR': return `${who}我方致命率 +${p.v}%${d}`;
    default: return null;
  }
}
const bossOnStore = () => store.get('bossOn', {});
const tplKey = t => t ? `${t.kind}:${t.id}` : '';
function bossPresets(st){
  if(!st.tpl) return [];
  const on = bossOnStore()[tplKey(st.tpl)] || [];
  return st.tpl.presets.map(p => ({...p, label:presetLabel(p), on:on.includes(p.id)})).filter(p => p.label);
}
function renderStage(){
  const st = stageNow();
  $('mode').value = st.mode;
  for(const b of $('modeSeg').children) b.classList.toggle('on', b.dataset.m === st.mode);
  for(const el of document.querySelectorAll('[data-for]')){
    const f = el.dataset.for.split(' ');
    el.hidden = !(f.includes(st.mode) || (f.includes('pickEl') && st.pickEl));
  }
  const e = st.el;
  const strong = Object.keys(BEATS).filter(k => BEATS[k] === e);
  const avoid = (e === 'Light' || e === 'Dark') ? '' : `　避開 ${elChip(BEATS[e])}`;
  const tips = e !== 'None' ? `<p>優勢屬性 ${strong.map(elChip).join(' ')}${avoid}</p>` : '';
  // 弱點選單
  const wpSel = $('sWp'), wpCur = wpSel.value;
  const wps = st.tpl ? st.tpl.wp : [];
  wpSel.innerHTML = '<option value="0">不打弱點</option>' + wps.map(v => `<option value="${v}">弱點 +${v}%</option>`).join('');
  if([...wpSel.options].some(o => o.value === wpCur)) wpSel.value = wpCur;
  wpSel.closest('label').hidden = wpSel.closest('label').hidden || !wps.length;
  let boss = '';
  if(st.tpl){
    const t = st.tpl, ps = bossPresets(st);
    const sp = t.sp ? `起始 SP ${t.sp.start}、每回合 +${t.sp.recover}${t.sp.maxSp ? `、上限 ${t.sp.maxSp}` : ''}` : '';
    boss = `<div class="boss"><p><b>${esc(t.name)}</b>：${t.atk === 'MATK' ? '魔法' : '物理'}攻擊${t.res ? `・屬性抗性 ${t.res}%` : ''}${t.imm.length ? `・免疫${t.imm.map(k => ({knockback:'擊退', silence:'沉默', weakening:'弱化'}[k] || k)).join('、')}` : ''}${sp ? `・${esc(sp)}` : ''}</p>`
      + (ps.length ? `<p class="muted" style="margin-top:8px">首領技能的效果（勾選後從第 1 回合起計入，持續到效果結束）：</p><div class="bst">${ps.map(p => `<label class="sw"><input type="checkbox" data-tpl="${esc(tplKey(t))}" data-pid="${esc(p.id)}" ${p.on ? 'checked' : ''}> ${esc(p.label)}</label>`).join('')}</div>` : '')
      + `<details class="adv"><summary>首領技能一覽（${t.skills.length}）</summary><ul class="why">${t.skills.map(k => `<li><b>${esc(k.code || '')} ${esc(k.name || '')}</b>：${esc((k.desc || '').replace(/\n/g, ' '))}</li>`).join('')}</ul></details></div>`;
  } else if(st.mode === 'fh' || st.mode === 'event' || st.mode === 'guild'){
    boss = '<p class="muted">這個首領在 BD2DB 還沒有技能資料，只用屬性計算。</p>';
  }
  $('stageCard').innerHTML = `<div class="stage"><span class="big ${esc(e)}">${esc(EL[e])}</span><div><h3>${esc(st.name)}</h3><small>${esc(st.sub)}</small></div></div>${tips}${st.lines.map(l => `<p>${esc(l)}</p>`).join('')}${boss}`;
}

/* ---------- 結果 ---------- */
function pickPool(cfg){
  let pool = C.filter(c => owned.has(c.id)), note = '';
  if(cfg.all) pool = C.slice();
  else if(cfg.borrow && owned.size){ note = '已擁有的服裝之外，最多借用 2 名。'; pool = C.slice() }
  else if(cfg.borrow){ cfg.borrow = false; pool = C.slice(); note = '還沒勾選擁有的服裝，先以全部服裝計算；到「我的服裝」勾選後才會套用「借 2 名」。' }
  else if(!pool.length){ pool = C.slice(); note = '還沒勾選擁有的服裝，先以全部服裝計算。' }
  if(cfg.all) cfg.borrow = false;
  return {pool: pool.map(c => derive(c, cfg)), note};
}
function run(){
  saveSettings();
  const cfg = cfgNow();
  const {pool, note} = pickPool(cfg);
  $('results').innerHTML = '<div class="card empty" style="grid-column:1/-1">計算中…</div>';
  setTimeout(() => {
    const t0 = performance.now();
    const {best, candCount, size, screened} = solve(cfg, pool);
    const ms = Math.round(performance.now() - t0);
    $('resHead').innerHTML = `<span class="badge acc">${esc(MODE_NAME[cfg.mode])}</span><span class="badge">${esc(cfg.st.name)}</span><span class="badge">${size} 人</span><span>從 ${pool.length} 套中挑 ${candCount} 套候選，快速估算後取前 ${screened} 隊逐回合模擬 ${cfg.turns} 回合（${ms} 毫秒）</span>${note ? `<span class="warn-t">${esc(note)}</span>` : ''}`;
    if(!best.length){
      $('results').innerHTML = `<div class="card empty" style="grid-column:1/-1">${cfg.req ? `你的服裝湊不出「${esc(reqText(cfg.req))}」的隊伍，可以勾選「不限擁有」看看。` : `在起始 SP ${cfg.sp} 的限制下找不到可行的隊伍，試著提高起始 SP 或減少人數。`}</div>`;
      return;
    }
    const top = best[0][0];
    $('results').innerHTML = best.map(([score, team], i) => teamCard(i + 1, team, cfg, top)).join('');
  }, 30);
}
function teamCard(rank, team, cfg, top){
  const r = SIM.simulate(team, cfg, true);
  const tot = i => r.per[i].dmg + r.per[i].dot;
  const max = Math.max(...team.map((c, i) => tot(i)), 1);
  const mem = r.seq.map((c, k) => {
    const i = c._i, pr = r.per[i], d = tot(i);
    const lent = cfg.borrow && !owned.has(c.id) ? ' <span class="badge warn">借用</span>' : '';
    const sp = cfg.spInf ? '' : `・SP ${c.sp}`;
    const lvb = ` <span class="badge">+${c.lv}</span>`;
    const bu = pr.burst ? ` <span class="badge acc">爆發 ${pr.burst}</span>` : '';
    const act = cfg.turns > 1 ? `・出手 ${pr.acts} 次` : (pr.acts ? '' : '・<span class="warn-t">沒出手</span>');
    const meter = d > 0
      ? `<div class="meter"><div class="bar"><i style="width:${(d / max * 100).toFixed(1)}%"></i></div><div>${fmt(d)}（${Math.round(d / (r.total || 1) * 100)}%）${pr.dot ? `<br><small>持續傷害 ${fmt(pr.dot)}</small>` : ''}</div></div>`
      : `<div class="meter">${esc(supportLine(c, cfg))}</div>`;
    return `<div class="mem"><div class="n">${k + 1}</div>${av(c)}<div class="who"><b>${esc(nameOf(c))}</b><small>${elChip(c.el)}${lvb}${bu} ${esc(ROLE[c.role] || c.role || '')}${sp}${act}${lent}</small></div>${meter}</div>`;
  });
  // 逐回合明細
  const lines = [];
  for(const x of r.log){
    if(x.end){ lines.push(`<li class="muted">第 ${x.t} 回合結束，剩餘 SP ${cfg.spInf ? '不限' : x.sp}</li>`); continue }
    if(x.skip){ lines.push(`<li class="muted">第 ${x.t} 回合　${esc(nameOf(x.c))}：${esc(x.skip)}，沒有出手</li>`); continue }
    const h = x.hit;
    const parts = h ? `：${h.kind === 'fixed' ? '固定傷害 ' : ''}${fmt(h.base)} × ${Math.round(h.pct * 10) / 10}% × ${h.hits} 擊 × 攻擊加成 ${(1 + h.atkBuf / 100).toFixed(2)} × 暴擊 ${h.crit.toFixed(2)} × 增傷易傷 ${(1 + (h.up + h.vuln) / 100).toFixed(2)} × 屬性 ${h.elem.toFixed(2)} × 防禦 ${h.def.toFixed(2)}${h.barrier < 1 ? ` × 防護罩 ${h.barrier.toFixed(2)}` : ''}${h.wp > 1 ? ` × 弱點 ${h.wp.toFixed(2)}` : ''}（連鎖另計）` : '';
    lines.push(`<li>第 ${x.t} 回合　<b>${esc(x.label ? (x.c.cid === 'Lancelot' ? `盟友 ${x.label}` : `${nameOf(x.c)} 的召喚物「${x.label}」`) : nameOf(x.c))}</b>${x.bl ? `（爆發 ${x.bl}）` : ''}　${x.dmg ? fmt(x.dmg) : '輔助'}${esc(parts)}</li>`);
  }
  const notes = [];
  if(r.helper) notes.push(`<li>盟友蘭斯洛特 Lv${cfg.helper.lv}（第 ${cfg.helper.from}～${cfg.helper.from + 5} 回合）另外造成 ${fmt(r.helper)}，已算進總傷害；隊員的傷害條不含這部分。</li>`);
  if(cfg.turns >= 11) notes.push('<li>第 11 回合起計入死亡時間（每 2 回合雙方各加攻擊 +100%、防禦 −100%、增傷 +50%）。</li>');
  if(cfg.bossOn.length) notes.push(`<li>計入的首領效果：${esc(cfg.bossOn.map(p => p.label).join('、'))}</li>`);
  const miss = [...new Set(team.flatMap(c => c.efNotes || []))];
  if(miss.length) notes.push(`<li>沒有算進去：${esc(miss.join('、'))}</li>`);
  const extra = [];
  if(cfg.req) extra.push(`符合${reqText(cfg.req)}`);
  if(cfg.mode === 'castle') extra.push(`最高單次出手 ${fmt(r.maxOne)}`);
  if(cfg.borrow){ const b = team.filter(c => !owned.has(c.id)).length; extra.push(`借用 ${b} 名，支援獎勵 ${[4, 3, 0][b]}`) }
  const spTxt = cfg.spInf ? 'SP 不限' : `花費 SP ${r.spUsed}（起始 ${cfg.sp}、每回合 +${cfg.spRec}${r.spGain ? `、技能回復 +${r.spGain}` : ''}）`;
  return `<div class="card team${rank === 1 ? ' first' : ''}"><div class="team-h"><span class="rank">第 ${rank} 名</span><span class="score">${fmt(r.total)}</span><span class="muted">${cfg.turns} 回合總傷害・${rank > 1 ? `第一名的 ${Math.round(r.total / top * 100)}%・` : ''}${spTxt}</span></div>
  <div class="faces">${r.seq.map(c => av(c)).join('')}</div>
  ${extra.length ? `<div class="muted" style="font-size:13px;margin-bottom:6px">${esc(extra.join('・'))}</div>` : ''}
  ${mem.join('')}
  <details><summary>計算依據（出手順序 1→${r.seq.length}，逐回合）</summary><ul class="why">${lines.join('')}${notes.join('')}</ul></details></div>`;
}
function supportLine(c, cfg){
  if(hasDmg(c) && !deals(c, cfg)) return `${c.dt === 'Magic' ? '魔法' : '物理'}傷害在這裡無效，只算輔助效果`;
  const bits = c.fx.filter(f => usable(f, cfg) && (f.scope === 'team' || f.scope === 'enemy') && STAT[f.stat] && !(cfg.spInf && /^SP/.test(f.stat))).map(f => `${f.scope === 'enemy' ? '敵' : '隊'}${STAT[f.stat]} ${f.v}${/%/.test(f.stat) ? '%' : ''}`);
  return bits.length ? bits.join('・') : '估算中沒有直接加成（可能是治療、護盾或有條件的效果）';
}

/* ---------- 我的服裝 ---------- */
let rel = '';
function match(c, q){ return !q || [c.ch, c.co, c.zch, c.zco].join(' ').toLowerCase().includes(q) }
function renderRoster(){
  const q = $('rq').value.trim().toLowerCase(), of = $('rOwn').value;
  const groups = new Map();
  for(const c of C){
    if(rel && c.el !== rel) continue;
    if(of === 'own' && !owned.has(c.id) || of === 'not' && owned.has(c.id)) continue;
    if(!match(c, q)) continue;
    if(!groups.has(c.ch)) groups.set(c.ch, []);
    groups.get(c.ch).push(c);
  }
  $('roster').innerHTML = [...groups.values()].map(list => chCard(list)).join('') || '<div class="empty">沒有符合的服裝。</div>';
  updateOwn();
}
function chCard(list){
  const h = list[0], cs = chB(h), cp = CH[h.ch], ch = h.ch;
  const parts = cp ? CH_PARTS.map(([k, n]) => `<button type="button" class="pt${cs[k] ? ' on' : ''}" data-ch="${esc(ch)}" data-part="${k}" aria-pressed="${!!cs[k]}" title="${esc(statText(cp[k], h.el))}">${n}</button>`).join('') : '';
  const lv = lvOf(ch), full = lv >= 100;
  const lvCtl = `<label class="lvb"><input type="checkbox" class="clvf" data-ch="${esc(ch)}" ${full ? 'checked' : ''}> 滿 100 等</label>${full ? '' : `<label class="lvb">Lv <input type="number" class="clv" data-ch="${esc(ch)}" value="${lv}" min="1" max="99"></label>`}`;
  const g = build.gear[ch], gOn = g && SLOTS.some(k => g[k]?.id);
  return `<div class="ch" data-chcard="${esc(ch)}"><div class="ch-h">${elChip(h.el)}<span>${esc(h.zch || h.ch)}</span><span class="cps">${parts}</span></div>
    <div class="chbar">${lvCtl}<details class="gear" data-ch="${esc(ch)}"><summary>裝備：${gOn ? '已設定' : '未設定（用預設）'}</summary>${gearEditor(ch)}</details></div>
    <div class="cos">${list.map(c => coTile(c)).join('')}</div></div>`;
}
function gearEditor(ch){
  const t = chType(ch), g = build.gear[ch] || {};
  const stats = gearStats(ch, {gearDef:'none'});
  const rows = SLOTS.map(slot => {
    const s = g[slot] || {};
    // 任何角色都能穿任一種裝備（推薦配裝也會混用物理/魔法部件），同類型的排前面
    const items = G.items.filter(x => x.part === slot && (x.cat !== 'Exclusive' || x.ch === ch) && !['N', 'R', 'SR'].includes(x.cat))
      .sort((a, b) => (b.cat === 'Exclusive') - (a.cat === 'Exclusive') || (slot === 'Jewelry' ? 0 : (b.st === t) - (a.st === t)));
    const it = items.find(x => x.id === s.id);
    const opt = (list, cur, lab = k => GKEY_ZH[k] || k) => list.map(k => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(lab(k))}</option>`).join('');
    const tiers = it ? (it.cat === 'Exclusive' ? ['EX UR', 'EX SR'] : TIERS) : [];
    const subKeys = G.subKeys[it ? it.st : (slot === 'Jewelry' ? 'jewelry' : t)] || [];
    const cell = (cls, html, lab) => `<label class="gf"><span>${lab}</span>${html}</label>`;
    return `<div class="grow"><b>${SLOT_ZH[slot]}</b>
      ${cell('', `<select class="gs" data-ch="${esc(ch)}" data-slot="${slot}" data-f="id"><option value="">未裝備</option>${items.map(x => `<option value="${esc(x.id)}" ${x.id === s.id ? 'selected' : ''}>${esc(x.n)}${x.cat === 'Exclusive' ? '（專屬）' : x.cat === 'Monster' ? '（魔獸）' : ''}</option>`).join('')}</select>`, '裝備')}
      ${it ? cell('', `<select class="gs" data-ch="${esc(ch)}" data-slot="${slot}" data-f="tier">${opt(tiers, s.tier || (it.cat === 'Exclusive' ? 'EX UR' : it.tier), k => k)}</select>`, '等級') : ''}
      ${it ? cell('', `<select class="gs" data-ch="${esc(ch)}" data-slot="${slot}" data-f="m1">${opt(it.m1, s.m1 || it.m1[0])}</select>`, '主屬性') : ''}
      ${it && it.m2.length ? cell('', `<select class="gs" data-ch="${esc(ch)}" data-slot="${slot}" data-f="m2">${opt(it.m2, s.m2 || it.m2[0])}</select>`, '第二主屬性') : ''}
      ${it ? cell('', `<input type="number" class="gs" data-ch="${esc(ch)}" data-slot="${slot}" data-f="r" value="${+s.r || 0}" min="0" max="24">`, '精煉分數') : ''}
      ${it ? [0, 1, 2].map(k => cell('', `<select class="gs" data-ch="${esc(ch)}" data-slot="${slot}" data-f="sub${k}"><option value="">無</option>${opt(subKeys, (s.subs || [])[k])}</select>`, `副屬性 ${k + 1}`)).join('') : ''}
    </div>`;
  }).join('');
  const sum = Object.entries(stats).filter(([, v]) => v).map(([k, v]) => `${({atk:'攻擊', atkP:'攻擊%', matk:'魔攻', matkP:'魔攻%', hp:'生命', hpP:'生命%', cr:'致命率', cd:'致命傷害', defP:'防禦', mresP:'魔防'})[k] || k} +${Math.round(v * 100) / 100}`).join('、');
  return `<div class="gedit">${recPanel(ch)}${rows}<p class="note">裝備合計：${sum || '—'}。精煉分數就是裝備圖示上的數字（0～24）；副屬性數值依裝備等級固定。</p>
    <div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn sm gpre" data-ch="${esc(ch)}">套用 UR4 畢業配裝</button><button type="button" class="btn sm gclr" data-ch="${esc(ch)}">清除裝備</button></div></div>`;
}
// 推薦裝備：選服裝的推薦配裝、首領攻擊類型、要不要用專屬裝備，看清單後一鍵套用
const recUi = {};
function recPanel(ch){
  const cos = C.filter(c => c.ch === ch && (c.rec || []).length);
  if(!cos.length) return '';
  const u = recUi[ch] ||= {cid:(recCostume(ch) || cos[0]).id, ri:0, enemy:'physical', ex:false};
  if(!cos.some(c => c.id === u.cid)) u.cid = cos[0].id;
  const c = byId[u.cid], recs = c.rec || [], r = recs[u.ri] || recs[0];
  const opts = cos.map(x => (x.rec || []).map((rr, i) => `<option value="${esc(x.id)}|${i}" ${x.id === u.cid && i === (+u.ri || 0) ? 'selected' : ''}>${esc(x.zco || x.co)}：${esc(rr.label)}</option>`).join('')).join('');
  const nm = id => G.items.find(i => i.id === id)?.n || id;
  let body;
  if(!r.b) body = `<p class="note">這套服裝的配裝還沒有人評估${r.reason ? `（${esc(r.reason)}）` : ''}，可以先用 UR4 畢業配裝。</p>`;
  else {
    const g = recGear(ch, u.cid, u.ri, u.enemy, u.ex);
    const exSlot = u.ex && r.ex ? (r.ex[u.enemy] || r.ex.physical)?.slot : null;
    body = `<table class="rtab"><tbody>${SLOTS.filter(k => g[k]).map(k => { const s = g[k], alt = (r.b[u.enemy]?.[k]?.alt || []).filter(a => k !== exSlot).map(nm);
      return `<tr><th>${SLOT_ZH[k]}</th><td>${esc(nm(s.id))}${k === exSlot ? '（專屬）' : ''}${alt.length ? `<small>　或 ${esc(alt.join('、'))}</small>` : ''}</td><td>${esc([s.m1, s.m2].filter(Boolean).map(x => GKEY_ZH[x] || x).join('／'))}</td><td>${esc((s.subs || []).length ? '副 ' + GKEY_ZH[s.subs[0]] + ' ×3' : '')}</td></tr>` }).join('')}</tbody></table>
      ${SLOTS.some(k => !g[k]) ? `<p class="note">沒列出的部位（${SLOTS.filter(k => !g[k]).map(k => SLOT_ZH[k]).join('、')}）影響不大，套用時維持原本設定。</p>` : ''}
      ${(r.notes || []).map(n => `<p class="note">${esc(n)}</p>`).join('')}`;
  }
  return `<div class="rec"><div><b>推薦裝備</b>${r.badge ? `<span class="tag">${esc(r.badge)}</span>` : ''}</div>
    <div class="rrow"><label class="gf"><span>依服裝</span><select class="rsel" data-ch="${esc(ch)}" data-f="co">${opts}</select></label>
    <label class="gf"><span>首領攻擊</span><select class="rsel" data-ch="${esc(ch)}" data-f="enemy"><option value="physical" ${u.enemy === 'physical' ? 'selected' : ''}>物理</option><option value="magic" ${u.enemy === 'magic' ? 'selected' : ''}>魔法</option></select></label>
    ${r.ex ? `<label class="gf ck"><input type="checkbox" class="rsel" data-ch="${esc(ch)}" data-f="ex" ${u.ex ? 'checked' : ''}><span>用專屬裝備</span></label>` : ''}</div>
    ${body}${r.b ? `<button type="button" class="btn sm grec" data-ch="${esc(ch)}">套用推薦配裝</button>` : ''}</div>`;
}
function coTile(c){
  const b = coB(c), own = owned.has(c.id);
  const pots = (c.pots || []).map((p, i) => `<button type="button" class="pt${b.p[i] !== false ? ' on' : ''}${p.k === 'none' && !/^追加效果/.test(p.t) ? ' nc' : ''}" data-id="${esc(c.id)}" data-i="${i}" aria-pressed="${b.p[i] !== false}" title="${esc(p.t)}${p.k === 'none' && !/^追加效果/.test(p.t) ? '（首領戰不影響傷害）' : ''}">${esc(potShort(p))}</button>`).join('');
  const bur = (c.bursts || []).length ? `<select class="bu" data-id="${esc(c.id)}" aria-label="${esc(nameOf(c))} 爆發階段" title="${esc(c.bursts.map(x => `階段 ${x.lv}（SP ${x.sp}）：${x.t}`).join('\n'))}"><option value="0">爆發未開</option>${c.bursts.map(x => `<option value="${x.lv}" ${+(b.bu ?? 0) === x.lv ? 'selected' : ''}>爆發 ${x.lv}</option>`).join('')}</select>` : '';
  const tree = c.tree || [];
  const tot = tree.reduce((s, n) => s + n.n, 0), on = tree.reduce((s, n) => s + treeN(c, n), 0);
  const TZ = {atk:'攻擊', atkP:'攻擊', matk:'魔攻', matkP:'魔攻', hp:'生命', hpP:'生命', defP:'防禦', mresP:'魔防', cr:'致命率', cd:'致命傷害', el:'屬性傷害'};
  const treeHtml = tree.length ? `<details class="tr"><summary>釋放潛力 ${on}/${tot}</summary>${tree.map(n => `<label class="tn"><span>${esc(TZ[n.s] || n.s)} +${n.v}${/P$|cr|cd|el/.test(n.s) ? '%' : ''}${n.perm ? '<small>（共同）</small>' : ''}</span><select class="tnv" data-id="${esc(c.id)}" data-k="${esc(n.k)}">${Array.from({length:n.n + 1}, (_, k) => `<option value="${k}" ${treeN(c, n) === k ? 'selected' : ''}>${k}/${n.n}</option>`).join('')}</select></label>`).join('')}</details>` : '';
  return `<div class="co${own ? ' own' : ''}"><label class="ownl"><input type="checkbox" class="own" data-id="${esc(c.id)}" ${own ? 'checked' : ''} aria-label="${esc(nameOf(c))}"><span class="tick"><svg width="11" height="11"><use href="#i-check"/></svg></span>${av(c)}<span>${esc(c.zco || c.co)}</span></label>
    <div class="bd"><select class="lv" data-id="${esc(c.id)}" aria-label="${esc(nameOf(c))} 強化等級">${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${+b.lv === n ? 'selected' : ''}>+${n}</option>`).join('')}</select>${bur}${pots ? `<div class="pts">${pots}</div>` : ''}${treeHtml}</div></div>`;
}
function rerenderCh(ch, openGear){
  const el = document.querySelector(`[data-chcard="${CSS.escape(ch)}"]`); if(!el) return;
  const list = C.filter(c => c.ch === ch && [...el.querySelectorAll('input.own')].some(i => i.dataset.id === c.id));
  const tmp = document.createElement('div'); tmp.innerHTML = chCard(list); const n = tmp.firstElementChild;
  if(openGear) n.querySelector('details.gear').open = true;
  el.replaceWith(n);
}
function updateOwn(){ $('ownCount').textContent = `已勾選 ${owned.size} 套` }

/* ---------- 備份：把勾選與強化設定帶到別台裝置 ---------- */
const backupData = () => ({app:'bd2-team', v:1, at:new Date().toISOString(), owned:[...owned], build});
function restoreBackup(text){
  let d; try{ d = JSON.parse(String(text).trim()) }catch{ return '看不懂這份備份，請確認是完整的備份內容。' }
  if(!d || d.app !== 'bd2-team' || !Array.isArray(d.owned)) return '這不是隊伍計算器的備份。';
  const ids = d.owned.filter(id => byId[id]);
  owned = new Set(ids); store.set('owned', ids);
  build = {co: d.build?.co || {}, ch: d.build?.ch || {}, lv: d.build?.lv || {}, gear: d.build?.gear || {}, tree: d.build?.tree || {}}; saveBuild();
  renderRoster();
  return `已匯入：勾選 ${ids.length} 套${d.owned.length > ids.length ? `（${d.owned.length - ids.length} 套已不在資料中，略過）` : ''}。`;
}
function bkMsg(t){ $('bkMsg').textContent = t }
function visibleIds(){return [...$('roster').querySelectorAll('input.own')].map(i => i.dataset.id)}
function visibleChars(){return [...new Set(visibleIds().map(id => byId[id]?.ch).filter(Boolean))]}

/* ---------- 資料表 ---------- */
function renderData(){
  const q = $('dq').value.trim().toLowerCase(), g = $('dgap').value;
  const rows = C.filter(c => (!g || (g === 'gap') === c.missing.length > 0) && (!q || [c.ch, c.co, c.zch, c.zco, c.skill, ...(c.pots || []).map(p => p.t)].join(' ').toLowerCase().includes(q)));
  $('dataMeta').textContent = `共 ${C.length} 套服裝，${C.filter(c => c.missing.length).length} 套有缺漏，目前顯示 ${rows.length} 套。`;
  $('dtable').tBodies[0].innerHTML = rows.map(c => `<tr><td><div class="nm">${av(c)}<div><b>${esc(nameOf(c))}</b>${c.skill ? `<small>${esc(c.skill)}</small>` : ''}</div></div></td><td>${elChip(c.el)} ${c.dt === 'Magic' ? '魔法' : '物理'}</td><td>${esc(ROLE[c.role] || c.role || '')}</td>
    <td>${c.spLv ? `${c.spLv[0]}→${c.spLv[5]}` : (c.sp ?? '—')} / ${c.cd ?? '—'}</td><td>${esc(TGT[c.tgt] || c.tgt || '—')}</td>
    <td>${c.pct != null ? `${c.pct}% × ${c.hits ?? '?'}${c.scale && c.scale !== 'ATK' && c.scale !== 'MATK' ? `（${esc(SCALE[c.scale] || '特殊計算')}）` : ''}` : '—'}</td>
    <td class="txt">${(c.pots || []).length ? c.pots.map(p => esc(p.t)).join('<br>') : '<span class="muted">缺資料</span>'}${(c.bursts || []).length ? `<br><b>爆發</b>：${c.bursts.map(x => `${x.lv}（SP ${x.sp}）${esc(x.t)}`).join('；')}` : ''}${(c.summons || []).length ? `<br><b>召喚物</b>：${c.summons.map(x => esc(x.n) + (x.stay ? `（常駐，每回合 SP ${x.sp}）` : '（出手一次）')).join('、')}` : ''}</td><td class="gap">${esc(c.missing.join('、'))}</td>
    <td>${c.src ? `<a href="${esc(c.src)}">來源</a>` : ''}</td></tr>`).join('');
}

/* ---------- 說明：各模式 ---------- */
function renderModeDocs(){
  const host = u => { try{ return new URL(u).hostname.replace(/^www\./, '') }catch{ return '' } };
  const card = (title, body, src) => `<div class="card"><h3>${title}</h3>${body}${src && src.length ? `<p class="source">${src.slice(0, 4).filter(host).map(u => `<a href="${esc(u)}">${esc(host(u))}</a>`).join('・')}</p>` : ''}</div>`;
  const ul = a => a && a.length ? `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const out = [
    card('魔物討伐', `<p>選一期首領（第 1～${B.length} 期，最新的在最上面），依首領屬性套用剋制。復刻期會標示。</p>`),
    card('活動', `<p>依活動名稱選一期，用該期「活動魔物討伐」的首領屬性計算。一般關卡與挑戰關卡（各 15 關，8 回合內獲勝、全員存活為通關條件）沒有公開的敵人資料，可改用「自訂」。</p><p class="muted">首領與活動名稱沒有找到可靠的繁中來源，所以只標示期數、開始日期與屬性。</p>`),
  ];
  const m = M.castle, g = M.guild, a = M.arena;
  if(m) out.push(card('惡魔城', `<p>${esc(noEn(m.summary_zh))}</p><p>做法：傲慢之塔 1～6 樓會強制符合屬性人數條件，並顯示最高單人傷害；憤怒之塔只算魔法輸出，嫉妒之塔只算物理輸出；慾望之塔自選敵人屬性。救贖之塔是隨機輪抽，沒有做。</p><p class="muted">除了傲慢之塔，其他繁中塔名是依英文推測。</p>${ul(m.gaps?.slice(0, 3))}`, m.sources));
  if(g) out.push(card('公會聯合戰', `<p>${esc(g.summary_zh)}</p><p>做法：7 人隊伍、可借 2 名未擁有的服裝，依首領屬性排首回合傷害。蘭斯洛特、弱點部位、首領 HP 與多回合輸出都還沒算。首領清單只收錄部分賽季，年份與繁中名稱多半不完整。</p>${ul(g.gaps?.slice(0, 3))}`, g.sources));
  if(a) out.push(card('黃金競技場', `<p>${esc(a.summary_zh)}</p><p>做法：因為技能不耗 SP、沒有冷卻，以不受 SP 限制、無屬性的首輪傷害排名，同角色不同服裝可同時上場。每季的 Cost 上限、服裝 Cost 表、祝福與禁用服裝沒有公開資料，沒有套用；PvP 勝負也取決於對手，結果只能當參考。</p>${ul(a.gaps?.slice(0, 3))}`, a.sources));
  out.push(card('自訂', '<p>自己選敵人屬性，其餘照「計算假設」。適合活動一般關卡或還沒收錄的首領。</p>'));
  $('modeDocs').innerHTML = out.join('');
}

/* ---------- 外觀 ---------- */
const LOOKS = ['auto', 'light', 'dark'], LOOK_NAME = {auto:'自動', light:'淺色', dark:'深色'}, LOOK_ICON = {auto:'#i-auto', light:'#i-sun', dark:'#i-moon'};
let look = store.get('look', 'auto');
const mq = matchMedia('(prefers-color-scheme: dark)');
function applyLook(){
  const host = document.documentElement.dataset.theme;
  const dark = look === 'dark' || (look === 'auto' && (host ? host === 'dark' : mq.matches));
  const want = dark ? 'dark' : 'light';
  if(document.documentElement.dataset.look !== want) document.documentElement.dataset.look = want;
  for(const b of document.querySelectorAll('.look')){ b.querySelector('use')?.setAttribute('href', LOOK_ICON[look]); const n = b.querySelector('.lookName'); if(n) n.textContent = LOOK_NAME[look] }
}
applyLook();
mq.addEventListener?.('change', applyLook);
new MutationObserver(applyLook).observe(document.documentElement, {attributes:true, attributeFilter:['data-theme']});
for(const b of document.querySelectorAll('.look')) b.addEventListener('click', () => { look = LOOKS[(LOOKS.indexOf(look) + 1) % 3]; store.set('look', look); applyLook() });

/* ---------- 路由 ---------- */
const TITLES = {calc:'算隊伍', roster:'我的服裝', data:'資料表', method:'說明'};
function route(){
  const h = (location.hash || '#calc').slice(1);
  const v = TITLES[h] ? h : 'calc';
  for(const s of document.querySelectorAll('.view')) s.classList.toggle('on', s.id === 'v-' + v);
  for(const a of document.querySelectorAll('#nav a, #tabs a')) a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + v);
  $('topTitle').textContent = TITLES[v];
  if(v === 'roster') renderRoster();
  if(v === 'data') renderData();
}

async function boot(){
  try{
    const [c, b, m, h, g, bs] = await Promise.all(['costumes', 'bosses', 'modes', 'characters', 'gear', 'bossSkills'].map(n => fetch(`data/${n}.json`).then(r => r.json())));
    G = g; BS = bs;
    HELP = await fetch('data/helpers.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
    C = c.sort(byElName); B = b; M = m; CH = h; byId = Object.fromEntries(C.map(x => [x.id, x]));
  }catch(e){ $('results').innerHTML = '<div class="card empty" style="grid-column:1/-1">資料載入失敗，請重新整理。</div>'; return }
  owned = new Set([...owned].filter(id => byId[id]));
  // 資料更新日期（GitHub 自動更新寫的 data/meta.json；沒有就不顯示）
  fetch('data/meta.json').then(r => r.ok ? r.json() : null).then(mt => {
    if(!mt?.updated) return;
    const v = document.querySelector('.ver'); if(v) v.title = `資料更新：${mt.updated}`;
    const d = $('dataMeta'); if(d && !d.dataset.mt){ d.dataset.mt = 1; const p = document.createElement('p'); p.className = 'note';
      p.textContent = `資料更新：${mt.updated}${mt.added?.length ? `。${mt.addedOn || ''} 新增：${mt.added.join('、')}` : ''}`; d.after(p) }
  }).catch(() => {});
  const rev = B.slice().reverse();
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // 台灣日期
  const soon = b => b.start && b.start > today ? '（即將開始）' : '';
  $('boss').innerHTML = rev.map(b => `<option value="${b.season}">第 ${b.season} 期｜${esc(EL[b.el])}屬性｜${esc(b.start)}${b.rerun ? '（復刻）' : ''}${soon(b)}</option>`).join('');
  $('ev').innerHTML = rev.filter(b => b.event).map(b => `<option value="${b.season}">${esc(String(b.start || '').slice(0, 7))}｜第 ${b.season} 期活動｜${esc(EL[b.el])}屬性</option>`).join('');
  $('tower').innerHTML = TOWERS.map(t => `<option value="${t.id}">${esc(t.name)}${t.req ? `｜${esc(reqText(t.req))}` : ''}</option>`).join('');
  $('gboss').innerHTML = guildBosses().map((g, i) => `<option value="${i}">${esc(EL[g.element] || '?')}屬性｜${esc(guildName(g, i))}${g.dates ? `｜${esc(zhDates(g.dates))}` : ''}</option>`).join('');
  loadSettings();
  renderStage();
  for(const id of SETTINGS) $(id).addEventListener('change', () => { saveSettings(); renderStage() });
  $('stageCard').addEventListener('change', e => {
    const t = e.target; if(!t.dataset.pid) return;
    const all = bossOnStore(), k = t.dataset.tpl, cur = new Set(all[k] || []);
    t.checked ? cur.add(t.dataset.pid) : cur.delete(t.dataset.pid);
    all[k] = [...cur]; store.set('bossOn', all);
  });
  $('modeSeg').addEventListener('click', e => { const m = e.target.closest('button')?.dataset.m; if(!m) return; $('mode').value = m; saveSettings(); renderStage() });
  $('run').addEventListener('click', run);
  $('rq').addEventListener('input', renderRoster);
  $('rOwn').addEventListener('change', renderRoster);
  $('bkCopy').addEventListener('click', async () => {
    const t = JSON.stringify(backupData());
    try{ await navigator.clipboard.writeText(t); bkMsg('已複製，到另一台裝置貼進下面的框再按「匯入」。') }
    catch{ $('bkText').value = t; $('bkText').select(); bkMsg('無法自動複製，備份文字已放進下面的框，請手動全選複製。') }
  });
  $('bkIn').addEventListener('click', () => $('bkFile').click());
  $('bkFile').addEventListener('change', async e => { const f = e.target.files[0]; if(f) bkMsg(restoreBackup(await f.text())); e.target.value = '' });
  $('bkApply').addEventListener('click', () => { const t = $('bkText').value; if(!t.trim()) return bkMsg('先把備份文字貼進框裡。'); const m = restoreBackup(t); bkMsg(m); if(m.startsWith('已匯入')) $('bkText').value = '' });
  $('relSeg').addEventListener('click', e => { const b = e.target.closest('button'); if(!b) return; rel = b.dataset.e; for(const x of $('relSeg').children) x.classList.toggle('on', x === b); renderRoster() });
  $('roster').addEventListener('change', e => {
    const t = e.target, id = t.dataset?.id; if(!id) return;
    if(t.classList.contains('own')){ t.checked ? owned.add(id) : owned.delete(id); store.set('owned', [...owned]); t.closest('.co')?.classList.toggle('own', t.checked); updateOwn() }
    if(t.classList.contains('lv')){ const b = coB(byId[id]); build.co[id] = {...b, lv:+t.value}; saveBuild() }
    if(t.classList.contains('bu')){ const b = coB(byId[id]); build.co[id] = {...b, bu:+t.value}; saveBuild() }
    if(t.classList.contains('tnv')){ build.tree[id] = {...(build.tree[id] || {}), [t.dataset.k]:+t.value}; saveBuild();
      const c = byId[id], tot = c.tree.reduce((s, n) => s + n.n, 0), on = c.tree.reduce((s, n) => s + treeN(c, n), 0); t.closest('details').querySelector('summary').textContent = `釋放潛力 ${on}/${tot}` }
  });
  // 角色等級與裝備（以角色為單位）
  $('roster').addEventListener('change', e => {
    const t = e.target, ch = t.dataset?.ch; if(!ch) return;
    if(t.classList.contains('clvf')){ build.lv[ch] = t.checked ? 100 : 90; saveBuild(); rerenderCh(ch) }
    if(t.classList.contains('clv')){ build.lv[ch] = Math.max(1, Math.min(99, +t.value || 1)); saveBuild() }
    if(t.classList.contains('gs')){
      const slot = t.dataset.slot, f = t.dataset.f, g = build.gear[ch] ||= {};
      let s = g[slot] ? {...g[slot]} : {};
      if(f === 'id'){ s = t.value ? {id:t.value, r:24, subs:[]} : null }
      else if(f.startsWith('sub')){ const subs = (s.subs || []).slice(); subs[+f.slice(3)] = t.value; s.subs = subs }
      else s[f] = f === 'r' ? Math.max(0, Math.min(24, +t.value || 0)) : t.value;
      g[slot] = s; saveBuild(); rerenderCh(ch, true);
    }
  });
  $('roster').addEventListener('change', e => {
    const t = e.target.closest('.rsel'); if(!t) return;
    const ch = t.dataset.ch, u = recUi[ch];
    if(t.dataset.f === 'co'){ const [cid, ri] = t.value.split('|'); u.cid = cid; u.ri = +ri }
    else if(t.dataset.f === 'enemy') u.enemy = t.value; else u.ex = t.checked;
    rerenderCh(ch, true);
  });
  $('roster').addEventListener('click', e => {
    const b = e.target.closest('.gpre, .gclr, .grec'); if(!b) return;
    const ch = b.dataset.ch;
    if(b.classList.contains('grec')){ const u = recUi[ch]; build.gear[ch] = {...(build.gear[ch] || {}), ...recGear(ch, u.cid, u.ri, u.enemy, u.ex)} }
    else if(b.classList.contains('gpre')) build.gear[ch] = presetGear(ch); else delete build.gear[ch];
    saveBuild(); rerenderCh(ch, true);
  });
  $('roster').addEventListener('click', e => {
    const t = e.target.closest('button.pt'); if(!t) return;
    if(t.dataset.part){ const ch = t.dataset.ch, cur = chB({ch}); build.ch[ch] = {...cur, [t.dataset.part]: !cur[t.dataset.part]}; }
    else { const id = t.dataset.id, b = coB(byId[id]), p = b.p.slice(); p[+t.dataset.i] = p[+t.dataset.i] === false; build.co[id] = {...b, p}; }
    const on = !t.classList.contains('on'); t.classList.toggle('on', on); t.setAttribute('aria-pressed', on); saveBuild();
  });
  const setLv = n => { visibleIds().forEach(id => { build.co[id] = {...coB(byId[id]), lv:n} }); saveBuild(); renderRoster() };
  const setCh = v => { visibleChars().forEach(ch => { build.ch[ch] = {eng:v, awk:v} }); saveBuild(); renderRoster() };
  $('rLv5').addEventListener('click', () => setLv(5)); $('rLv0').addEventListener('click', () => setLv(0));
  $('rChOn').addEventListener('click', () => setCh(true)); $('rChOff').addEventListener('click', () => setCh(false));
  $('rAll').addEventListener('click', () => { visibleIds().forEach(i => owned.add(i)); store.set('owned', [...owned]); renderRoster() });
  $('rNone').addEventListener('click', () => { visibleIds().forEach(i => owned.delete(i)); store.set('owned', [...owned]); renderRoster() });
  $('dq').addEventListener('input', renderData); $('dgap').addEventListener('change', renderData);
  addEventListener('hashchange', route);
  addEventListener('claude:export', e => e.detail?.setRows?.('#dtable', C.map(c => ({角色:c.zch || c.ch, 服裝:c.zco || c.co, 技能:c.skill || '', 屬性:EL[c.el], 定位:ROLE[c.role] || c.role, 擁有:owned.has(c.id) ? '是' : '', SP:c.spLv ? `${c.spLv[0]}→${c.spLv[5]}` : (c.sp ?? ''), 冷卻:c.cd ?? '', 目標:c.tgt ?? '', 倍率:c.pct ?? '', 段數:c.hits ?? '', 技能潛能:(c.pots || []).map(p => p.t).join('、'), 缺漏:c.missing.join('、'), 來源:c.src || ''}))));
  renderModeDocs();
  updateOwn();
  route();
  window.claude?.hot?.snapshot?.(() => ({settings: readSettings()}));
  if(typeof globalThis.__test === 'function') globalThis.__test({run, evaluate, solve, cfgNow, stageNow, pickPool, renderStage, renderRoster, renderData, setOwned: ids => { owned = new Set(ids) }});
}
boot();
}
