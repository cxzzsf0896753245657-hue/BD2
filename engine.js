/* 多回合戰鬥模擬：依 BD2DB 戰鬥模型（每套服裝的 ef）逐回合計算
   ・遊戲回合：我方在單數回合（1、3、5…）出手，敵方在雙數回合。持續回合、冷卻、死亡時間都以遊戲回合計，
     所以「2 回合」的增益撐不到自己下一次出手，冷卻 5 要等到第 7 回合。cfg.turns 是我方出手次數。
     黃金競技場（cfg.pvp）例外：雙方同一回合輪流出手，連鎖不重置。
   ・持續傷害在每個遊戲回合結束時結算（敵方回合也算），會暴擊、吃當下的增益，不增加連鎖
   ・傷害公式（Compendium）：基礎 × 倍率 × (1＋攻擊%) × 暴擊期望 × 連鎖 × (1＋易傷＋增傷) × 屬性 × 防禦 × 防護罩 × 弱點
     固定傷害：不暴擊，不受防禦、防護罩、易傷影響；純粹傷害：不受防禦、防護罩影響
     屬性：優勢 ×(1＋(50＋屬性傷害)%)；火水風劣勢 ×(1－首領屬性抗性)；其餘 ×1
*/
const SIM = (() => {
  const BEATS = {Fire:'Wind', Wind:'Water', Water:'Fire', Light:'Dark', Dark:'Light'};
  const TRI = new Set(['Fire', 'Water', 'Wind']);   // 只有火水風有屬性劣勢
  const EL_KEY = {fire:'Fire', water:'Water', wind:'Wind', light:'Light', dark:'Dark'};
  const STAT_BUFF = new Set(['ATK%', 'MATK%', 'CDMG', 'CR', 'ADMG', 'HP%', 'stat:ATK', 'stat:MATK', 'stat:HP', 'stat:DEF', 'stat:MDEF']);
  const NONE = [], NOFLAG = {stat:false, aug:false}, HP_CAP = 50000, CHAIN_CAP = 100, FOREVER = 1e6;

  // 數值：VALUEn / HITn 依這套服裝目前的強化、潛能、爆發取值
  const val = (vals, r, d = 0) => r == null ? d : typeof r === 'string' ? (vals[r] ?? d) : r;
  const durOf = (vals, r) => { const d = Math.round(val(vals, r, 1)); return d < 0 ? FOREVER : Math.max(1, d) };
  // 死亡時間：第 11 回合起每 2 回合雙方各加一層（攻擊 +100%、防禦 −100%、增傷 +50%）
  const deathK = t => t >= 11 ? Math.floor((t - 11) / 2) + 1 : 0;
  const atkMatch = (modAtk, dt) => !modAtk || modAtk === 'ALL' || (modAtk === 'MATK') === (dt === 'Magic');
  // 屬性倍率，admg＝面板＋增益的屬性傷害%
  function elemMult(el, admg, cfg){
    const E = cfg.enemy;
    if(!E || E === 'None') return 1;
    if(BEATS[el] === E) return 1 + (cfg.advP + admg) / 100;
    return TRI.has(el) && BEATS[E] === el ? 1 - (cfg.res ?? 50) / 100 : 1;
  }
  const isDealer = (c, only) => (!only || c.dt === only) && ((c.ef || []).some(e => e.k === 'dmg' && !e.counter) || (c.summons || []).some(s => s.ef.some(e => e.k === 'dmg')));

  // 效果依時機先分好類、欄位補齊成同一種形狀（搜尋要跑十萬次，差很多）；每份 ef 只整理一次
  const FIELDS = ['when', 'k', 'mode', 'cond', 'b', 'role', 'tgt', 'side', 'v', 'fv', 'tv', 'main', 'sub', 'base', 'per', 'stack', 'fb', 'n', 'max', 'dur', 'atk', 'vt', 'fvt', 'tvt',
    'lim', 'grp', 'dt', 'tdt', 'hits', 'dot', 'cb', 'counter', 'op', 'scope', 'tick', 'key', 'what', 'buckets', 'dots', 'keys', 'ids', 'id'];
  const COND = ['t', 'plusSource', 'plusLevel', 'threshold', 'dotType', 'sourceScope', 'stackGroupKey', 'minStacks', 'spSource'];
  const shape = (keys, o) => { const r = {}; for(const k of keys) r[k] = o[k]; return r };
  const MISC = new Set(['state', 'chainKeep', 'extend', 'remove']);
  const REFS = ['v', 'fv', 'tv', 'main', 'sub', 'base', 'per', 'stack', 'fb', 'n', 'dur', 'hits', 'tick'];
  const planCache = new WeakMap(); let nextId = 1;
  // vals：這套服裝在某個爆發階段的數值，先代進效果裡（VALUEn → 數字）。同一效果在各階段的 id 相同，用來判斷「同一來源」
  function planOf(ef, vals){
    let p = planCache.get(vals); if(p && p.ef === ef) return p;
    let id0 = planCache.get(ef); if(!id0){ id0 = nextId; nextId += ef.length + 1; planCache.set(ef, id0) }
    const all = ef.map((e, k) => {
      const o = {...shape(FIELDS, e), cond:e.cond ? shape(COND, e.cond) : undefined, id:id0 + k};
      for(const f of REFS) if(typeof o[f] === 'string') o[f] = vals[o[f]];
      if(o.dot) o.dot = {type:o.dot.type, dur:typeof o.dot.dur === 'string' ? vals[o.dot.dur] : o.dot.dur};
      return o;
    });
    const by = (...w) => all.filter(e => w.includes(e.when) && (e.k === 'mod' || e.k === 'summon' || MISC.has(e.k)));
    p = {ef, key:id0, pre:by('beforeActionPhase', 'beforeHit', 'beforeEachHit'), first:by('afterFirstHit'), post:by('afterEachHit', 'afterAction', 'onHit'),
      hit:all.filter(e => e.k === 'dmg' && !e.dot && e.when === 'onHit'), perHit:by('onOwnerHitChainGain'),
      late:all.filter(e => e.k === 'sp' || (e.k === 'dmg' && e.when !== 'onHit') || e.when === 'onAttacked'), cd:all.filter(e => e.k === 'cd' && e.when !== 'onAttacked'),
      night:all.find(e => e.k === 'state' && e.key === 'Nightmare'), rampage:all.some(e => e.cond?.spSource === 'turnPlannedRemainingSp'),
      flags:all.some(e => /BuffS?/i.test(e.cond?.t || ''))};
    planCache.set(vals, p); return p;
  }
  /* 模擬只用得到的欄位，做成固定形狀的小物件（服裝資料有四十多欄，直接用會慢一倍） */
  const unitCache = new WeakMap();
  function unitOf(c){
    let u = unitCache.get(c); if(u) return u;
    const B = c._valsB || [{}];
    u = {c, ef:c.ef || NONE, el:c.el, dt:c.dt, sp:c.sp || 0, cd:c.cd || 0, lv:c.lv, _atk:c._atk, _hp:c._hp, _cr:c._cr, _cdmg:c._cdmg, _admg:c._admg,
      _burstMax:c._burstMax || 0, bursts:(c.bursts || NONE).map(b => b.sp || 0), _valsB:B, plans:B.map(v => planOf(c.ef || NONE, v)), _plusPot:!!c._plusPot, summons:c.summons || NONE, _label:null, _bl:0, _paid:0};
    unitCache.set(c, u); return u;
  }

  // 首領狀態（使用者勾選的首領技能效果）→ 開場就套用
  function bossStates(cfg){
    const out = {enemy:[], team:[]};
    for(const [k, p] of (cfg.bossOn || []).entries()){
      const m = {b:'', v:p.v, n:1, atk:p.atk, vt:null, until:p.dur > 0 ? p.dur : FOREVER, src:-1 - k, stack:false, grp:null, hitLost:false, boss:true};
      if(p.b === 'Barrier') out.enemy.push({...m, b:'Barrier'});
      else if(p.b === 'DMG' && p.type === 'Debuff') out.enemy.push({...m, b:'Vuln', vt:p.vt || 'all', atk:null});
      else if(p.b === 'DamageImmune') out.enemy.push({...m, b:'Immune', v:100});
      else if(p.b === 'ChainDMG') out.enemy.push({...m, b:'ChainDMG', atk:null});
      else if(p.b === 'ATK%' || p.b === 'MATK%') out.team.push({...m, b:p.b, v:p.type === 'Debuff' ? -p.v : p.v, atk:null});
      else if(p.b === 'CDMG' || p.b === 'ADMG' || p.b === 'CR') out.team.push({...m, b:p.b, atk:null});
    }
    return out;
  }

  /* team：每位隊員一套服裝，順序就是每回合的出手順序。
     sched（可省略）：換服裝出手的行動表，sched[第幾次出手－1] = [[隊員編號, 服裝], …]（依出手順序）；
       同一角色每回合只用一套，每套服裝各自算冷卻，增益掛在角色身上所以換服裝仍有效。省略時整場用 team 那一套。
     policy：爆發的 SP 分配
     0＝先出手的先開；1＝先替後面隊友的爆發留 SP；2＝再替下次出手的技能留 SP；3＝同 1，但常駐召喚物不替下次留 SP（0 也是） */
  function simulate(team0, cfg, detail, policy = 0, sched0 = null){
    const team = team0.map(unitOf), sched = sched0 && sched0.map(r => { const o = []; for(const x of r) if(x[1]) o.push([x[0], unitOf(x[1])]); return o });
    const N = Math.max(1, cfg.turns || 1), pvp = !!cfg.pvp, step = pvp ? 1 : 2, last = pvp ? N : 2 * N - 1;
    const n = team.length, H = cfg.helper && cfg.helper.data ? cfg.helper : null, hi = n;
    const maxSp = cfg.maxSp || 999;
    const boss = bossStates(cfg);
    const enemy = boss.enemy;                      // 敵人身上的狀態
    const mods = [], costMods = [];                // 每位隊員身上的增益、SP 消耗增減
    for(let i = 0; i <= n; i++){ mods.push(boss.team.map(m => ({...m}))); costMods.push([]) }
    const nextMods = [], dots = [], marks = [], reacts = [], pending = [], stays = {}, spTicks = [];
    const ready = [];                              // 每位隊員用過的服裝 → 可再出手的回合
    for(let i = 0; i < n; i++) ready.push([]);
    const rdOf = (i, c) => { for(const x of ready[i]) if(x.c === c) return x.t; return 1 };
    const setRd = (i, c, v) => { for(const x of ready[i]) if(x.c === c){ x.t = v; return } ready[i].push({c, t:v}) };
    const whole = team.map((c, i) => [i, c]);
    const seqOf = r => sched ? sched[r - 1] || NONE : whole;
    let t = 1, sp = cfg.sp, chains = 0, keepUntil = 0, keepMax = 0, plannedSp = 0;
    let total = 0, spUsed = 0, spGain = 0, maxOne = 0;
    const per = mods.map(() => ({dmg:0, dot:0, acts:0, burst:0, co:new Map()}));   // co：每套服裝各自的出手次數、傷害、爆發
    const coOf = (i, c) => { let x = per[i].co.get(c.c); if(!x) per[i].co.set(c.c, x = {c:c.c, dmg:0, acts:0, burst:0}); return x };
    const log = detail ? [] : null;

    const live = m => m.until >= t;
    const isVuln = m => m.b === 'Vuln';
    const dotKinds = type => dots.filter(d => live(d) && (!type || d.type === type));
    const enemyDebuffs = () => enemy.filter(m => live(m) && !m.boss).length + dotKinds().length;
    const gainSp = v => { if(cfg.spInf) return; sp = Math.max(0, Math.min(maxSp, sp + v)); if(v > 0) spGain += v };
    // 同一來源再次施加：疊加型加層數、其他型刷新；過期的不算
    function put(list, m, max){
      let j = -1; for(let k = 0; k < list.length; k++) if(list[k].src === m.src){ j = k; break }
      if(j < 0){ if(max && m.n > max) m.n = max; list.push(m); return }
      m.n = Math.min(max || 99, m.stack && live(list[j]) ? list[j].n + m.n : m.n);
      list[j] = m;
    }

    function condOk(c, cond, i, flags){
      if(!cond) return true;
      const th = cond.threshold || 0;
      switch(cond.t){
        case 'plusIsOpend': return cond.plusSource === 'burst' ? (c._bl || 0) >= (cond.plusLevel || 1) : !!c._plusPot;
        case 'targetAmount': case 'perTarget': case 'perHitTargetDot': case 'isMainTarget': case 'perDebuff': case 'perBuff':
        case 'perStatusTotal': case 'perMarkTarget': case 'perStatWeakeningTarget': case 'perCostSp': case 'nightmare': return true;
        case 'isUnderDot': case 'hitTargetUnderDot': return dotKinds().length > 0;
        case 'isUnderTarget': case 'statusAny': return enemy.some(m => (m.b === 'Taunt' || m.b === 'ConcentratedFire') && live(m));
        case 'isVulnerability': return enemy.some(m => isVuln(m) && live(m));
        case 'debuffCountThreshold': return enemyDebuffs() >= th;
        case 'buffCountThreshold': return mods[i].filter(m => live(m) && m.v > 0).length >= th;
        case 'hasStatBuffs': return flags.stat;
        case 'noStatBuffs': return !flags.stat;
        case 'hasAugmentationBuffs': return flags.aug;
        case 'noAugmentationBuffs': return !flags.aug;
        case 'over': return chains >= th;
        case 'under': return chains <= th;
        case 'chainOver6': return chains >= 6;
        case 'targetIsLight': return cfg.enemy === 'Light';
        case 'targetIsATK': return cfg.bossAtk !== 'MATK';
        case 'stateStackAtLeast': return mods[i].some(m => m.grp === cond.stackGroupKey && live(m) && m.n >= (cond.minStacks || 1));
        default: return !!cfg.cond;
      }
    }
    // 「每有一個…」的數量（首領戰只有一個目標）
    function countFor(cond, i, vals){
      switch(cond?.t){
        case 'perDebuff': return cond.sourceScope === 'range' ? mods[i].filter(m => live(m) && m.v < 0).length : enemyDebuffs();
        case 'perBuff': return mods[i].filter(m => live(m) && m.v > 0).length;
        case 'perHitTargetDot': return dotKinds().length;
        case 'perStatusTotal':
          if(cond.stackGroupKey) return mods[i].reduce((s, m) => s + (m.grp === cond.stackGroupKey && live(m) ? m.n : 0), 0);
          return dotKinds(cond.dotType).reduce((s, d) => s + d.n, 0);
        case 'perMarkTarget': return enemy.some(m => m.b === 'IgnoreEvasionMark' && live(m)) ? 1 : 0;
        case 'perStatWeakeningTarget': return enemy.some(m => m.b.startsWith('stat:') && live(m)) ? val(vals, 'VALUE4', 1) : 0;
        default: return 1;
      }
    }
    // 除了技能倍率與連鎖以外的乘數（增益狀態沒變就可以共用）
    function factors(c, i, kind, isDot){
      const f = {elem:1, def:1, barrier:1, wp:1, crit:1, atkBuf:0, up:0, vuln:0, chainAdd:1, step:0, kind};
      f.base = kind === 'hp' ? HP_CAP : kind === 'hpShield' ? Math.min(c._hp, HP_CAP) : kind === 'constant' ? 1 : c._atk;
      const dk = deathK(t), mag = c.dt === 'Magic';
      let chainDmg = 0, defDown = 100 * dk, admg = 0, up = 0, dotUp = 0, atkB = 0, cr = c._cr, cdmg = c._cdmg;
      const AK = mag ? 'MATK%' : 'ATK%';
      for(const m of mods[i]){
        if(m.until < t || (m.atk && m.atk !== 'ALL' && (m.atk === 'MATK') !== mag)) continue;
        const x = m.v * m.n;
        switch(m.b){
          case 'Chain': f.chainAdd += x; break;
          case 'ChainDMG': chainDmg += x; break;
          case 'ADMG': admg += x; break;
          case 'DMG': up += x; break;
          case 'DotUp': dotUp += x; break;
          case 'CR': cr += x; break;
          case 'CDMG': cdmg += x; break;
          default: if(m.b === AK) atkB += x;
        }
      }
      const vt = mag ? 'magic' : 'physical';
      for(const m of enemy){
        if(!live(m)) continue;
        if(m.b === 'ChainTake') f.chainAdd += m.v;
        else if(m.b === 'ChainDMG') chainDmg += m.v;
        else if(m.b === (mag ? 'stat:MDEF' : 'stat:DEF')) defDown += m.v * m.n;
        else if(m.b === 'Barrier'){ if(atkMatch(m.atk, c.dt)) f.barrier *= 1 - Math.min(99, m.v) / 100 }
        else if(isVuln(m)){
          const k = String(m.vt || 'all').toLowerCase();
          if(k === 'all' || k === 'general' || k === vt || EL_KEY[k] === c.el || (isDot && k === 'dot')) f.vuln += m.v * m.n;
        }
      }
      if(dots.some(live) && enemy.some(m => m.b === 'Immune' && live(m) && atkMatch(m.atk, c.dt))) f.barrier = 0;
      f.step = 0.10 + chainDmg / 100;
      if(kind === 'constant'){ f.vuln = 0; f.step = 0; return f }
      f.elem = elemMult(c.el, c._admg + admg, cfg);
      f.wp = 1 + (cfg.wp || 0) / 100;
      f.up = up + (isDot ? dotUp : 0) + 50 * dk;
      if(kind === 'normal' || kind === 'fixed' || kind === 'pure') f.atkBuf = atkB + 100 * dk;
      if(kind === 'fixed'){ f.vuln = 0; f.barrier = 1; return f }
      // 致命率超過 100% 的部分以 1:6 轉成致命傷害
      if(cr > 0) f.crit = 1 + Math.min(100, cr) / 100 * (cdmg + 6 * Math.max(0, cr - 100)) / 100;
      if(kind === 'pure'){ f.barrier = 1; return f }
      f.def = Math.max(0.1, Math.min(1, 1 - (Math.min(90, cfg.def) - defDown) / 100));
      return f;
    }
    const chainMul = f => 1 + f.step * Math.min(CHAIN_CAP, chains);
    const dmgOf = (f, pct, mul) => Math.max(0, f.base * pct / 100 * (1 + f.atkBuf / 100) * f.crit * mul * (1 + (f.vuln + f.up) / 100) * f.elem * f.def * f.barrier * f.wp);

    function applyMod(c, i, e, vals, flags, add){
      const ok = condOk(c, e.cond, i, flags), bool = e.mode === 'boolean';
      if((!ok && !bool) || e.role === 'shield') return;
      let v, cnt = 1;
      if(bool){ const r = ok ? e.tv : e.fv; if(r == null) return; v = val(vals, r) }
      else if(e.mode === 'stack'){ v = val(vals, e.stack ?? e.v); cnt = add ?? (e.n != null ? val(vals, e.n, 1) : countFor(e.cond, i, vals)); if(cnt <= 0) return }
      else v = val(vals, e.v);
      const vt = (ok ? e.tvt : e.fvt) || e.vt;
      const m = {b:e.b, v, n:cnt, atk:e.atk, vt, until:t + durOf(vals, e.dur) - 1, src:e.id, stack:e.mode === 'stack', grp:e.grp, hitLost:e.lim === 'hit', boss:false};
      if(e.side === 'enemy' || e.tgt === 'enemy'){
        if(e.b?.startsWith('stat:')) m.v = Math.abs(v);
        else if(e.b === 'DMG' && e.role === 'take') m.b = 'Vuln';
        else if(e.b === 'Chain') m.b = 'ChainTake';
        else if(e.b !== 'ChainDMG') return;
        put(enemy, m, e.max); return;
      }
      if(vt && vt !== 'all'){ if(vt !== 'dot') return; m.b = 'DotUp' }   // 只對普通攻擊有效的增益不計（不模擬普通攻擊）
      if(e.tgt === 'self') put(mods[i], m, e.max);
      else if(e.tgt === 'team') for(let j = 0; j <= n; j++) put(mods[j], m.stack ? {...m} : m, e.max);
      else if(e.tgt === 'next') nextMods.push({m, dur:durOf(vals, e.dur), max:e.max});
    }
    // 解除、延長、敵方狀態、SP 消耗增減
    function applyMisc(c, i, e, vals, flags){
      if(!condOk(c, e.cond, i, flags)) return;
      const src = e.id;
      if(e.k === 'state') put(enemy, {b:e.key, v:0, n:1, atk:null, vt:null, until:t + durOf(vals, e.dur) - 1, src, stack:false, grp:null, hitLost:false, boss:false});
      else if(e.k === 'chainKeep'){ keepUntil = t + durOf(vals, e.dur) - 1; keepMax = val(vals, e.v, CHAIN_CAP) }
      else if(e.k === 'extend'){
        const v = val(vals, e.v);
        if(e.scope === 'currentDebuffsOnly'){ for(const m of enemy) if(live(m) && !m.boss) m.until += v; for(const d of dots) if(live(d)) d.until += v }
        else { const l = mods[i]; for(let j = 0; j < l.length; j++) if(live(l[j]) && l[j].v > 0) l[j] = {...l[j], until:l[j].until + v} }
      } else if(e.k === 'remove'){
        const drop = (list, fn) => { for(let j = list.length - 1; j >= 0; j--) if(fn(list[j])) list.splice(j, 1) };
        if(e.side === 'enemy' || e.tgt === 'enemy'){
          if(e.dots) drop(dots, d => e.dots.includes(d.type));
          if(e.keys) drop(enemy, m => e.keys.includes('Vulnerability') && isVuln(m));
          if(e.buckets && /All|Barrier/.test(String(e.buckets))) drop(enemy, m => m.b === 'Barrier');
        } else if(e.what === 'harmful') for(const l of mods) drop(l, m => m.v < 0);
      } else if(e.k === 'sp' && e.scope === 'skillCost'){
        const m = {v:(e.op === 'minus' ? -1 : 1) * val(vals, e.v), n:1, until:t + durOf(vals, e.dur) - 1, src};
        for(let j = 0; j < n; j++) if(e.tgt === 'team' || j === i) put(costMods[j], {...m});
      }
    }

    // 一次出手的所有效果（服裝、召喚物、盟友共用）。key 用來區分效果來源
    function runEffects(c, i, plan, vals, spawn){
      const flags = !plan.flags ? NOFLAG : {stat:mods[i].some(m => live(m) && m.v > 0 && STAT_BUFF.has(m.b)), aug:mods[i].some(m => live(m) && m.v > 0 && m.b === 'DMG')};
      const phase = list => { for(const e of list){
        if(e.k === 'mod') applyMod(c, i, e, vals, flags);
        else if(e.k !== 'summon') applyMisc(c, i, e, vals, flags);
        else if(spawn && condOk(c, e.cond, i, flags)) spawn();
      } };
      phase(plan.pre);
      let dealt = 0, hitInfo = null, landed = 0, first = false;
      for(const e of plan.hit){
        const ok = condOk(c, e.cond, i, flags), kind = ok && e.tdt ? e.tdt : e.dt || 'normal';
        let pct = 0;
        switch(e.mode){
          case 'boolean': case 'mainSubBoolean': pct = val(vals, ok ? e.tv : e.fv); break;
          case 'mainSub': case 'mainSubReduce': pct = val(vals, e.main ?? e.v); break;
          case 'increase': pct = val(vals, e.base) + val(vals, e.per) * (e.cond?.t === 'perCostSp' ? (e.cond.spSource === 'skillCost' ? c._paid || 0 : plannedSp) : countFor(e.cond, i, vals)); break;
          case 'stack': { const k = countFor(e.cond, i, vals); pct = k ? val(vals, e.stack ?? e.v) * k : val(vals, e.fb); break }
          case 'chainBased': break;
          default: if(!ok) continue; pct = val(vals, e.v);
        }
        const hits = Math.max(1, Math.round(val(vals, e.hits, 1)));
        let f = factors(c, i, kind), sum = 0, pctSum = 0;
        for(let h = 0; h < hits; h++){
          let p = pct;
          if(e.mode === 'chainBased'){
            const after = chains + f.chainAdd, th = e.cond?.threshold || 0;
            p = val(vals, (e.cond?.t === 'chainUnder' ? after <= th : e.cond?.t === 'chainMulti' ? Math.floor(after / th) > Math.floor(chains / th) : after >= th) ? e.main : e.sub);
          }
          const mul = chainMul(f);
          sum += dmgOf(f, p, mul); pctSum += p;
          // 惡夢（索妮亞）：標記期間，隊友每一擊命中都由標記者追加一次傷害，連鎖沿用隊友當下的連鎖
          for(const m of marks) if(live(m) && (m.i !== i || c._label) && !(cfg.only && m.c.dt !== cfg.only)){
            const d = dmgOf(factors(m.c, m.i, 'normal'), m.pct, mul); per[m.i].dmg += d; total += d;
          }
          chains = Math.min(CHAIN_CAP, chains + f.chainAdd); landed++;
          let dirty = false;
          if(!first){ first = true; phase(plan.first); dirty = true }
          for(const m of plan.perHit){ applyMod(c, i, m, vals, flags, Math.floor(f.chainAdd)); dirty = true }
          if(dirty && h + 1 < hits){ const g = factors(c, i, kind); f = g }
        }
        if(cfg.only && c.dt !== cfg.only) sum = 0;
        dealt += sum;
        if(detail && (!hitInfo || sum > hitInfo.dmg)) hitInfo = {...f, dmg:sum, pct:pctSum / hits, hits};
      }
      if(!first) phase(plan.first);
      phase(plan.post);
      for(const e of plan.late){
        if(e.k === 'sp'){
          if(e.scope === 'skillCost') applyMisc(c, i, e, vals, flags);
          else if(e.when !== 'onAttacked' && e.side !== 'enemy' && condOk(c, e.cond, i, flags))
            gainSp((e.op === 'minus' ? -1 : 1) * (e.mode === 'increase' ? val(vals, e.base) + val(vals, e.per) * countFor(e.cond, i, vals) : val(vals, e.v)));
          if(e.tick) { const j = spTicks.findIndex(x => x.src === e.id), m = {src:e.id, v:val(vals, e.tick), until:t + durOf(vals, e.dur) - 1}; if(j < 0) spTicks.push(m); else spTicks[j] = m }
        } else if(e.k === 'dmg' && e.when === 'onAllyHitMarkedCell'){
          const m = {c, i, pct:val(vals, e.v), until:t + durOf(vals, plan.night?.dur) - 1};
          const j = marks.findIndex(x => x.i === i); if(j < 0) marks.push(m); else marks[j] = m;
        } else if(e.k === 'dmg' && e.dot && condOk(c, e.cond, i, flags)){
          const stack = e.mode === 'stack';
          put(dots, {c, i, src:e.id, type:e.dot.type, pct:val(vals, e.v), kind:e.dt || 'normal', n:stack ? Math.max(1, landed) : 1, stack, until:t + durOf(vals, e.dot.dur) - 1}, stack ? e.max : 1);
        } else if((e.when === 'onAttacked' || e.when === 'onCounterAttack') && cfg.cond){
          const m = {c, i, e, vals, until:t + (e.dur != null ? durOf(vals, e.dur) : 2) - 1}, j = reacts.findIndex(x => x.i === i && x.e.id === e.id);
          if(j < 0) reacts.push(m); else reacts[j] = m;
        }
      }
      return {dealt, hitInfo};
    }
    const credit = (i, d) => { per[i].dmg += d; total += d; if(d > maxOne) maxOne = d };

    // 召喚物：用召喚者的數值，效果與等級數值是召喚物自己的
    const summonUnit = (c, s) => ({...c, ef:s.ef, _label:s.n});
    function spawnFor(c, i){
      for(const s of c.summons || []){
        const u = summonUnit(c, s), key = c.c.cid + '>' + s.id, vals = s.lvv[Math.max(0, Math.min(5, c.lv ?? 5))] || {};
        if(s.stay) stays[key] = {u, i, vals, sp:s.sp || 0, cd:s.cd || 1, ready:t};
        else for(let q = 0; q < (s.count || 1); q++) pending.push({u, i, vals});
      }
    }
    // 公會盟友蘭斯洛特：從設定的回合起可用 6 個遊戲回合（出手 3 次），第一次用「救贖之擊」（易傷 200%），之後用「阿隆戴特的狂潮」
    let hUnit = null; const hCd = {};
    if(H){
      const lv = Math.max(1, Math.min(5, H.lv || 5)) - 1;
      hUnit = {...unitOf({ef:NONE, _valsB:[{}]}), c:{cid:'Lancelot'}, el:'None', dt:'Physical', _atk:H.data.atk[lv], _hp:0, _cr:0, _cdmg:0, _admg:0, _label:H.data.n, _lv:lv};
    }
    const act = (u, i, vals) => {
      const r = runEffects(u, i, planOf(u.ef, vals), vals); credit(i, r.dealt);
      if(detail) log.push({t, c:u.c, label:u._label, dmg:r.dealt, cost:0, bl:0, hit:r.hitInfo, chains});
    };
    const costOf = (i, c) => { if(cfg.spInf) return 0; let s = c.sp; for(const m of costMods[i]) if(live(m)) s += m.v; return Math.max(0, s) };
    // 後面還沒出手、這回合能出手的隊友需要的 SP（技能優先於爆發）
    function reserved(seq, from, budget){
      let base = 0, burst = 0;
      if(cfg.spInf) return {base, burst};
      for(let k = from; k < seq.length; k++){
        const [j, d] = seq[k]; if(rdOf(j, d) > t) continue;
        const cost = costOf(j, d); if(base + cost > budget) continue;
        base += cost; for(let q = 0; q < d._burstMax; q++) burst += d.bursts[q];
      }
      return {base, burst};
    }
    // 下次出手要用的 SP。from：這回合從第幾位開始還沒進冷卻（之後才會出手的，先當作會出手）
    function nextNeed(seq, from, round){
      let need = 0;
      for(const [j, d] of seqOf(round + 1)){
        let r = rdOf(j, d);
        if(r <= t) for(let k = from; k < seq.length; k++) if(seq[k][1] === d && seq[k][0] === j){ r = t + (d.cd || 0); break }
        if(r <= t + step) need += costOf(j, d);
      }
      return need;
    }

    for(t = 1; t <= last; t++){
      const mine = pvp || t % 2 === 1, round = pvp ? t : (t + 1) / 2;
      if(t > 1 && !pvp) chains = keepUntil >= t ? Math.min(chains, keepMax) : 0;
      if(mine){
        if(t > 1 && !cfg.spInf) sp = Math.min(maxSp, sp + (cfg.spRec || 0));
        // 盟友先出手（易傷給全隊吃）
        if(hUnit && round >= H.from && round < H.from + 3){
          const sk = H.data.skills, use = (hCd[0] || 0) <= t ? sk[0] : sk[1];
          if(use === sk[0]) hCd[0] = t + (use.cd[hUnit._lv] || 1);
          hUnit.ef = use.ef; act(hUnit, hi, use.lvv[hUnit._lv] || (use.lvv[hUnit._lv] = {})); per[hi].acts++;
        }
        const seq = seqOf(round);
        for(let q = 0; q < seq.length; q++){
          const i = seq[q][0], c = seq[q][1];
          if(rdOf(i, c) > t) continue;
          const cost = costOf(i, c);
          if(cost > sp){ if(detail) log.push({t, c:c.c, i, skip:'SP 不足'}); continue }
          if(!cfg.spInf){ sp -= cost; spUsed += cost }
          // 爆發：照設定的階段，只用保留給其他需要之外的 SP
          const rs = reserved(seq, q + 1, sp);
          let hold = rs.base + (policy >= 1 ? rs.burst : 0);
          if(policy === 2 && t + step <= last){ const need = nextNeed(seq, q, round); hold = Math.max(hold, rs.base + Math.max(0, Math.min(need, maxSp) - (cfg.spRec || 0))) }
          let bl = 0;
          while(bl < c._burstMax){ const need = cfg.spInf ? 0 : c.bursts[bl]; if(need > sp - hold) break; sp -= need; if(!cfg.spInf) spUsed += need; bl++ }
          c._bl = bl; c._paid = cost;
          // 暴走（奧利維耶・墮落之翼）：把這回合用不到的 SP 全部灌進去
          plannedSp = 0;
          if(!cfg.spInf && c.plans[0].rampage){ plannedSp = Math.max(0, sp - rs.base); sp -= plannedSp; spUsed += plannedSp }
          while(nextMods.length){ const x = nextMods.shift(); put(mods[i], {...x.m, until:t + x.dur - 1}, x.max) }
          const r = runEffects(c, i, c.plans[bl], c._valsB[bl], c.summons.length ? () => spawnFor(c, i) : null);
          let rd = t + (cfg.noCd ? 1 : Math.max(1, c.cd ?? 0));
          for(const e of c.plans[bl].cd) if(condOk(c, e.cond, i, {})){
            const v = val(c._valsB[bl], e.v ?? e.per);
            if(e.tgt === 'self') rd -= v;
            else if(e.tgt === 'next' && q + 1 < seq.length) for(const x of ready[seq[q + 1][0]]) if(x.t > t) x.t -= v;   // 下一位持有的所有服裝
          }
          setRd(i, c, rd);
          if(detail){ const x = coOf(i, c); x.dmg += r.dealt; x.acts++; x.burst = Math.max(x.burst, bl) }
          per[i].burst = Math.max(per[i].burst, bl);
          credit(i, r.dealt); per[i].acts++;
          if(detail) log.push({t, c:c.c, i, dmg:r.dealt, cost:cost + plannedSp, bl, hit:r.hitInfo, chains});
        }
        // 召喚物：自爆型在隊伍之後出手一次；常駐型花 SP 出手，用不到或會讓隊友下次 SP 不夠就不用
        while(pending.length){ const p = pending.shift(); act(p.u, p.i, p.vals) }
        for(const k in stays){
          const s = stays[k];
          if(s.ready > t || !s.u.ef.some(e => e.k === 'dmg' || (e.k === 'mod' && (e.b !== 'ADMG' || team.some(c => BEATS[c.el] === cfg.enemy))))) continue;
          if(!cfg.spInf){
            const need = t < last && (policy === 1 || policy === 2) ? nextNeed(NONE, 0, round) : 0;
            if(sp < s.sp || (need && sp - s.sp + (cfg.spRec || 0) < Math.min(need, maxSp))) continue;
            sp -= s.sp; spUsed += s.sp;
          }
          s.ready = t + Math.max(1, s.cd); act(s.u, s.i, s.vals);
        }
      }
      if(!mine || pvp){
        // 敵方回合：勾選「計入有條件的效果」時，假設每位隊員被打一次（受擊增益、反擊）
        for(const x of reacts){
          if(!live(x)) continue;
          const {c, i, e, vals} = x;
          if(e.k === 'mod') applyMod(c, i, e, vals, NOFLAG);
          else if(e.k === 'cd'){ const y = rdOf(i, c); if(y > t) setRd(i, c, y - val(vals, e.v)) }
          else if(e.k === 'sp') gainSp(val(vals, e.v));
          else if(e.k === 'dmg' && !(cfg.only && c.dt !== cfg.only) && (e.cb === 'casterAtk' || e.cb === 'casterMaxHp')){ const f = factors(c, i, e.dt || 'normal'); credit(i, dmgOf(f, val(vals, e.v), chainMul(f))) }
        }
        for(const l of mods) for(let j = l.length - 1; j >= 0; j--) if(l[j].hitLost) l.splice(j, 1);   // 「受到攻擊後消失」的增益
      }
      // 每個遊戲回合結束：持續傷害、SP 回復效果
      for(const d of dots){
        if(!live(d) || (cfg.only && d.c.dt !== cfg.only)) continue;
        const f = factors(d.c, d.i, d.kind, true), v = dmgOf(f, d.pct * d.n, chainMul(f));
        per[d.i].dot += v; total += v;
      }
      for(const s of spTicks) if(live(s)) gainSp(s.v);
      if(detail && mine) log.push({t, end:true, sp});
    }
    if(!detail) return total;
    return {total, per, log, spUsed, spGain, seq:team0, maxOne, helper:H ? per[hi].dmg + per[hi].dot : 0, helperActs:per[hi].acts};
  }
  return {simulate, elemMult, isDealer};
})();
