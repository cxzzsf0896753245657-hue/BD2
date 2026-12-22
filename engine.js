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
  const NONE = [], HP_CAP = 50000, CHAIN_CAP = 100, FOREVER = 1e6;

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
    'lim', 'grp', 'dt', 'tdt', 'hits', 'dot', 'cb', 'counter', 'op', 'scope', 'tick', 'key', 'what', 'buckets', 'dots', 'keys', 'ids', 'idx'];
  const COND = ['t', 'plusSource', 'plusLevel', 'threshold', 'dotType', 'sourceScope', 'stackGroupKey', 'minStacks', 'spSource'];
  const shape = (keys, o) => { const r = {}; for(const k of keys) r[k] = o[k]; return r };
  const MISC = new Set(['state', 'chainKeep', 'extend', 'remove']);
  const planCache = new WeakMap();
  function planOf(ef){
    let p = planCache.get(ef); if(p) return p;
    const all = ef.map((e, idx) => ({...shape(FIELDS, e), cond:e.cond ? shape(COND, e.cond) : undefined, idx}));
    const by = (...w) => all.filter(e => w.includes(e.when) && (e.k === 'mod' || e.k === 'summon' || MISC.has(e.k)));
    const hit = all.filter(e => e.k === 'dmg' && !e.dot && e.when === 'onHit');
    p = {pre:by('beforeActionPhase', 'beforeHit', 'beforeEachHit'), first:by('afterFirstHit'), post:by('afterEachHit', 'afterAction', 'onHit'), hit, perHit:by('onOwnerHitChainGain'),
      late:all.filter(e => e.k === 'sp' || (e.k === 'dmg' && e.when !== 'onHit') || e.when === 'onAttacked'), cd:all.filter(e => e.k === 'cd' && e.when !== 'onAttacked'),
      night:all.find(e => e.k === 'state' && e.key === 'Nightmare'), rampage:all.some(e => e.cond?.spSource === 'turnPlannedRemainingSp')};
    planCache.set(ef, p); return p;
  }

  // 首領狀態（使用者勾選的首領技能效果）→ 開場就套用
  function bossStates(cfg){
    const out = {enemy:[], team:[]};
    for(const p of cfg.bossOn || []){
      const m = {b:'', v:p.v, n:1, atk:p.atk, vt:null, until:p.dur > 0 ? p.dur : FOREVER, src:'boss:' + p.id, stack:false, grp:null, hitLost:false, boss:true};
      if(p.b === 'Barrier') out.enemy.push({...m, b:'Barrier'});
      else if(p.b === 'DMG' && p.type === 'Debuff') out.enemy.push({...m, b:'Vuln', vt:p.vt || 'all', atk:null});
      else if(p.b === 'DamageImmune') out.enemy.push({...m, b:'Immune', v:100});
      else if(p.b === 'ChainDMG') out.enemy.push({...m, b:'ChainDMG', atk:null});
      else if(p.b === 'ATK%' || p.b === 'MATK%') out.team.push({...m, b:p.b, v:p.type === 'Debuff' ? -p.v : p.v, atk:null});
      else if(p.b === 'CDMG' || p.b === 'ADMG' || p.b === 'CR') out.team.push({...m, b:p.b, atk:null});
    }
    return out;
  }

  /* team 的順序就是出手順序。policy：爆發的 SP 分配
     0＝先出手的先開；1＝先替後面隊友的爆發留 SP；2＝再替下次出手的技能留 SP；3＝同 1，但常駐召喚物不替下次留 SP（0 也是） */
  function simulate(team, cfg, detail, policy = 0){
    const N = Math.max(1, cfg.turns || 1), pvp = !!cfg.pvp, step = pvp ? 1 : 2, last = pvp ? N : 2 * N - 1;
    const n = team.length, H = cfg.helper && cfg.helper.data ? cfg.helper : null, hi = n;
    const maxSp = cfg.maxSp || 999;
    const boss = bossStates(cfg);
    const enemy = boss.enemy;                      // 敵人身上的狀態
    const mods = [], costMods = [];                // 每位隊員身上的增益、SP 消耗增減
    for(let i = 0; i <= n; i++){ mods.push(boss.team.map(m => ({...m}))); costMods.push([]) }
    const nextMods = [], dots = [], marks = [], reacts = [], pending = [], stays = {}, spTicks = [];
    const cdReady = team.map(() => 1);
    let t = 1, sp = cfg.sp, chains = 0, keepUntil = 0, keepMax = 0, plannedSp = 0;
    let total = 0, spUsed = 0, spGain = 0, maxOne = 0;
    const per = mods.map(() => ({dmg:0, dot:0, acts:0, burst:0}));
    const log = detail ? [] : null;

    const live = m => m.until >= t;
    const isVuln = m => m.b === 'Vuln';
    function stat(i, b, dt){ let s = 0; for(const m of mods[i]) if(m.b === b && m.until >= t && atkMatch(m.atk, dt)) s += m.v * m.n; return s }
    const dotKinds = type => dots.filter(d => live(d) && (!type || d.type === type));
    const enemyDebuffs = () => enemy.filter(m => live(m) && !m.boss).length + dotKinds().length;
    const gainSp = v => { if(cfg.spInf) return; sp = Math.max(0, Math.min(maxSp, sp + v)); if(v > 0) spGain += v };
    // 同一來源再次施加：疊加型加層數、其他型刷新；過期的不算
    function put(list, m, max){
      const j = list.findIndex(x => x.src === m.src);
      if(j < 0){ m.n = Math.min(max || 99, m.n); list.push(m); return }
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
      f.chainAdd = 1 + stat(i, 'Chain', c.dt);
      let chainDmg = stat(i, 'ChainDMG', c.dt), defDown = 100 * dk;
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
      f.elem = elemMult(c.el, c._admg + stat(i, 'ADMG', c.dt), cfg);
      f.wp = 1 + (cfg.wp || 0) / 100;
      f.up = stat(i, 'DMG', c.dt) + (isDot ? stat(i, 'DotUp', c.dt) : 0) + 50 * dk;
      if(kind === 'normal' || kind === 'fixed' || kind === 'pure') f.atkBuf = stat(i, mag ? 'MATK%' : 'ATK%', c.dt) + 100 * dk;
      if(kind === 'fixed'){ f.vuln = 0; f.barrier = 1; return f }
      // 致命率超過 100% 的部分以 1:6 轉成致命傷害
      const cr = c._cr + stat(i, 'CR', c.dt);
      if(cr > 0) f.crit = 1 + Math.min(100, cr) / 100 * (c._cdmg + stat(i, 'CDMG', c.dt) + 6 * Math.max(0, cr - 100)) / 100;
      if(kind === 'pure'){ f.barrier = 1; return f }
      f.def = Math.max(0.1, Math.min(1, 1 - (Math.min(90, cfg.def) - defDown) / 100));
      return f;
    }
    const chainMul = f => 1 + f.step * Math.min(CHAIN_CAP, chains);
    const dmgOf = (f, pct, mul) => Math.max(0, f.base * pct / 100 * (1 + f.atkBuf / 100) * f.crit * mul * (1 + (f.vuln + f.up) / 100) * f.elem * f.def * f.barrier * f.wp);

    function applyMod(c, i, e, vals, key, flags, add){
      const ok = condOk(c, e.cond, i, flags), bool = e.mode === 'boolean';
      if((!ok && !bool) || e.role === 'shield') return;
      let v, cnt = 1;
      if(bool){ const r = ok ? e.tv : e.fv; if(r == null) return; v = val(vals, r) }
      else if(e.mode === 'stack'){ v = val(vals, e.stack ?? e.v); cnt = add ?? (e.n != null ? val(vals, e.n, 1) : countFor(e.cond, i, vals)); if(cnt <= 0) return }
      else v = val(vals, e.v);
      const vt = (ok ? e.tvt : e.fvt) || e.vt;
      const m = {b:e.b, v, n:cnt, atk:e.atk, vt, until:t + durOf(vals, e.dur) - 1, src:key + ':' + e.idx, stack:e.mode === 'stack', grp:e.grp, hitLost:e.lim === 'hit', boss:false};
      if(e.side === 'enemy' || e.tgt === 'enemy'){
        if(e.b?.startsWith('stat:')) m.v = Math.abs(v);
        else if(e.b === 'DMG' && e.role === 'take') m.b = 'Vuln';
        else if(e.b === 'Chain') m.b = 'ChainTake';
        else if(e.b !== 'ChainDMG') return;
        put(enemy, m, e.max); return;
      }
      if(vt && vt !== 'all'){ if(vt !== 'dot') return; m.b = 'DotUp' }   // 只對普通攻擊有效的增益不計（不模擬普通攻擊）
      if(e.tgt === 'self') put(mods[i], m, e.max);
      else if(e.tgt === 'team') for(let j = 0; j <= n; j++) put(mods[j], {...m}, e.max);
      else if(e.tgt === 'next') nextMods.push({m, dur:durOf(vals, e.dur), max:e.max});
    }
    // 解除、延長、敵方狀態、SP 消耗增減
    function applyMisc(c, i, e, vals, key, flags){
      if(!condOk(c, e.cond, i, flags)) return;
      const src = key + ':' + e.idx;
      if(e.k === 'state') put(enemy, {b:e.key, v:0, n:1, atk:null, vt:null, until:t + durOf(vals, e.dur) - 1, src, stack:false, grp:null, hitLost:false, boss:false});
      else if(e.k === 'chainKeep'){ keepUntil = t + durOf(vals, e.dur) - 1; keepMax = val(vals, e.v, CHAIN_CAP) }
      else if(e.k === 'extend'){
        const v = val(vals, e.v);
        if(e.scope === 'currentDebuffsOnly'){ for(const m of enemy) if(live(m) && !m.boss) m.until += v; for(const d of dots) if(live(d)) d.until += v }
        else for(const m of mods[i]) if(live(m) && m.v > 0) m.until += v;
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
    function runEffects(c, i, vals, key, spawn){
      const plan = planOf(c.ef || NONE), flags = {stat:mods[i].some(m => live(m) && m.v > 0 && STAT_BUFF.has(m.b)), aug:mods[i].some(m => live(m) && m.v > 0 && m.b === 'DMG')};
      const phase = list => { for(const e of list){
        if(e.k === 'mod') applyMod(c, i, e, vals, key, flags);
        else if(e.k !== 'summon') applyMisc(c, i, e, vals, key, flags);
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
          for(const m of marks) if(live(m) && m.c !== c && !(cfg.only && m.c.dt !== cfg.only)){
            const d = dmgOf(factors(m.c, m.i, 'normal'), m.pct, mul); per[m.i].dmg += d; total += d;
          }
          chains = Math.min(CHAIN_CAP, chains + f.chainAdd); landed++;
          let dirty = false;
          if(!first){ first = true; phase(plan.first); dirty = true }
          for(const m of plan.perHit){ applyMod(c, i, m, vals, key, flags, Math.floor(f.chainAdd)); dirty = true }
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
          if(e.scope === 'skillCost') applyMisc(c, i, e, vals, key, flags);
          else if(e.when !== 'onAttacked' && e.side !== 'enemy' && condOk(c, e.cond, i, flags))
            gainSp((e.op === 'minus' ? -1 : 1) * (e.mode === 'increase' ? val(vals, e.base) + val(vals, e.per) * countFor(e.cond, i, vals) : val(vals, e.v)));
          if(e.tick) { const j = spTicks.findIndex(x => x.src === key), m = {src:key, v:val(vals, e.tick), until:t + durOf(vals, e.dur) - 1}; if(j < 0) spTicks.push(m); else spTicks[j] = m }
        } else if(e.k === 'dmg' && e.when === 'onAllyHitMarkedCell'){
          const m = {c, i, pct:val(vals, e.v), until:t + durOf(vals, plan.night?.dur) - 1};
          const j = marks.findIndex(x => x.i === i); if(j < 0) marks.push(m); else marks[j] = m;
        } else if(e.k === 'dmg' && e.dot && condOk(c, e.cond, i, flags)){
          const stack = e.mode === 'stack';
          put(dots, {c, i, src:key + ':' + e.idx, type:e.dot.type, pct:val(vals, e.v), kind:e.dt || 'normal', n:stack ? Math.max(1, landed) : 1, stack, until:t + durOf(vals, e.dot.dur) - 1}, stack ? e.max : 1);
        } else if((e.when === 'onAttacked' || e.when === 'onCounterAttack') && cfg.cond){
          const m = {c, i, e, key, vals, until:t + (e.dur != null ? durOf(vals, e.dur) : 2) - 1}, j = reacts.findIndex(x => x.key === key && x.e === e);
          if(j < 0) reacts.push(m); else reacts[j] = m;
        }
      }
      return {dealt, hitInfo};
    }
    const credit = (i, d) => { per[i].dmg += d; total += d; if(d > maxOne) maxOne = d };

    // 召喚物：用召喚者的數值，效果與等級數值是召喚物自己的
    const summonUnit = (c, s) => Object.assign(Object.create(c), {cid:c.cid + '>' + s.id, ef:s.ef, _label:s.n});
    function spawnFor(c, i){
      for(const s of c.summons || []){
        const u = summonUnit(c, s), vals = s.lvv[Math.max(0, Math.min(5, c.lv ?? 5))] || {};
        if(s.stay) stays[u.cid] = {u, i, vals, sp:s.sp || 0, cd:s.cd || 1, ready:t};
        else for(let q = 0; q < (s.count || 1); q++) pending.push({u, i, vals});
      }
    }
    // 公會盟友蘭斯洛特：從設定的回合起可用 6 個遊戲回合（出手 3 次），第一次用「救贖之擊」（易傷 200%），之後用「阿隆戴特的狂潮」
    let hUnit = null; const hCd = {};
    if(H){
      const lv = Math.max(1, Math.min(5, H.lv || 5)) - 1;
      hUnit = {cid:'Lancelot', el:'None', dt:'Physical', _atk:H.data.atk[lv], _hp:0, _cr:0, _cdmg:0, _admg:0, _label:H.data.n, _lv:lv};
    }
    const act = (u, i, vals, key) => {
      const r = runEffects(u, i, vals, key); credit(i, r.dealt);
      if(detail) log.push({t, c:u, label:u._label, dmg:r.dealt, cost:0, bl:0, hit:r.hitInfo, chains});
    };
    const costOf = i => { if(cfg.spInf) return 0; let s = team[i].sp; for(const m of costMods[i]) if(live(m)) s += m.v; return Math.max(0, s) };
    // 後面還沒出手、這回合能出手的隊友需要的 SP（技能優先於爆發）
    function reserved(from, budget){
      let base = 0, burst = 0;
      if(cfg.spInf) return {base, burst};
      for(let j = from; j < n; j++) if(cdReady[j] <= t){
        const cost = costOf(j); if(base + cost > budget) continue;
        base += cost; for(let k = 0; k < team[j]._burstMax; k++) burst += team[j].bursts[k].sp || 0;
      }
      return {base, burst};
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
          hUnit.ef = use.ef; act(hUnit, hi, use.lvv[hUnit._lv] || {}, 'H:' + use.id); per[hi].acts++;
        }
        for(let i = 0; i < n; i++){
          const c = team[i];
          if(cdReady[i] > t) continue;
          const cost = costOf(i);
          if(cost > sp){ if(detail) log.push({t, c, skip:'SP 不足'}); continue }
          if(!cfg.spInf){ sp -= cost; spUsed += cost }
          // 爆發：照設定的階段，只用保留給其他需要之外的 SP
          const rs = reserved(i + 1, sp);
          let hold = rs.base + (policy >= 1 ? rs.burst : 0);
          if(policy === 2 && t + step <= last){ let need = 0; for(let j = 0; j < n; j++) if(Math.max(cdReady[j], j === i ? t + (c.cd || 0) : cdReady[j] <= t ? t + (team[j].cd || 0) : 0) <= t + step) need += costOf(j); hold = Math.max(hold, rs.base + Math.max(0, Math.min(need, maxSp) - (cfg.spRec || 0))) }
          let bl = 0;
          while(bl < c._burstMax){ const need = cfg.spInf ? 0 : (c.bursts[bl].sp || 0); if(need > sp - hold) break; sp -= need; if(!cfg.spInf) spUsed += need; bl++ }
          c._bl = bl; c._paid = cost; per[i].burst = Math.max(per[i].burst, bl);
          // 暴走（奧利維耶・墮落之翼）：把這回合用不到的 SP 全部灌進去
          plannedSp = 0;
          if(!cfg.spInf && planOf(c.ef || NONE).rampage){ plannedSp = Math.max(0, sp - rs.base); sp -= plannedSp; spUsed += plannedSp }
          while(nextMods.length){ const x = nextMods.shift(); put(mods[i], {...x.m, until:t + x.dur - 1}, x.max) }
          const r = runEffects(c, i, c._valsB[bl], c.cid, () => spawnFor(c, i));
          cdReady[i] = t + (cfg.noCd ? 1 : Math.max(1, c.cd ?? 0));
          for(const e of planOf(c.ef || NONE).cd) if(condOk(c, e.cond, i, {})){
            const v = val(c._valsB[bl], e.v ?? e.per);
            if(e.tgt === 'self') cdReady[i] -= v;
            else if(e.tgt === 'next' && i + 1 < n && cdReady[i + 1] > t) cdReady[i + 1] -= v;
          }
          credit(i, r.dealt); per[i].acts++;
          if(detail) log.push({t, c, dmg:r.dealt, cost:cost + plannedSp, bl, hit:r.hitInfo, chains});
        }
        // 召喚物：自爆型在隊伍之後出手一次；常駐型花 SP 出手，用不到或會讓隊友下次 SP 不夠就不用
        while(pending.length){ const p = pending.shift(); act(p.u, p.i, p.vals, p.u.cid) }
        for(const k in stays){
          const s = stays[k];
          if(s.ready > t || !s.u.ef.some(e => e.k === 'dmg' || (e.k === 'mod' && (e.b !== 'ADMG' || team.some(c => BEATS[c.el] === cfg.enemy))))) continue;
          if(!cfg.spInf){
            let need = 0; if(t < last && (policy === 1 || policy === 2)) for(let j = 0; j < n; j++) if(cdReady[j] <= t + step) need += costOf(j);
            if(sp < s.sp || (need && sp - s.sp + (cfg.spRec || 0) < Math.min(need, maxSp))) continue;
            sp -= s.sp; spUsed += s.sp;
          }
          s.ready = t + Math.max(1, s.cd); act(s.u, s.i, s.vals, s.u.cid);
        }
      }
      if(!mine || pvp){
        // 敵方回合：勾選「計入有條件的效果」時，假設每位隊員被打一次（受擊增益、反擊）
        for(const x of reacts){
          if(!live(x)) continue;
          const {c, i, e, vals} = x;
          if(e.k === 'mod') applyMod(c, i, e, vals, x.key, {});
          else if(e.k === 'cd') cdReady[i] -= val(vals, e.v);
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
    return {total, per, log, spUsed, spGain, seq:team, maxOne, helper:H ? per[hi].dmg + per[hi].dot : 0, helperActs:per[hi].acts};
  }
  return {simulate, elemMult, isDealer};
})();
