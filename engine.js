/* 多回合戰鬥模擬：依 BD2DB 戰鬥模型（每套服裝的 ef）逐回合計算
   ・每回合依序出手；冷卻、SP（起始＋每回合回復，上限）、爆發階段都照規則
   ・增益／減益有持續回合；持續傷害（出血、燒傷、觸電…）在回合結束時結算
   ・傷害公式照社群整理的 BD2 公式：
     基礎 × 倍率 × (1＋攻擊%) × 暴擊期望 × 連鎖 × (1＋易傷＋增傷) × 屬性 × 防禦 × 防護罩 × 弱點
     屬性：有屬性優勢時 ×(1＋(50%＋屬性傷害)/100)；沒有優勢時改吃首領的屬性抗性
*/
const SIM = (() => {
  const BEATS = {Fire:'Wind', Wind:'Water', Water:'Fire', Light:'Dark', Dark:'Light'};
  const EL_KEY = {fire:'Fire', water:'Water', wind:'Wind', light:'Light', dark:'Dark'};
  const PRE = new Set(['beforeActionPhase', 'beforeHit', 'beforeEachHit']);
  const HIT = new Set(['onHit', 'afterEachHit']);
  const POST = new Set(['afterFirstHit', 'afterAction']);
  const TRIG = new Set(['onAttacked', 'onCounterAttack']);

  // 數值：VALUEn / HITn 依這套服裝目前的強化、潛能、爆發取值
  const val = (vals, r, d = 0) => r == null ? d : typeof r === 'string' ? (vals[r] ?? d) : r;

  // 死亡時間：第 11 回合起每 2 回合雙方各加一層（攻擊 +100%、防禦 −100%、增傷 +50%）
  const deathK = t => t >= 11 ? Math.floor((t - 11) / 2) + 1 : 0;
  const deals = (c, cfg) => (c.ef || []).some(e => e.k === 'dmg') && (!cfg.only || c.dt === cfg.only);
  function atkMatch(modAtk, dt){ return !modAtk || modAtk === 'ALL' || (modAtk === 'MATK') === (dt === 'Magic') }

  // 首領狀態（使用者勾選的首領技能效果）→ 開場就套用
  function bossStates(cfg){
    const out = {enemy:[], team:[]};
    for(const p of cfg.bossOn || []){
      const until = p.dur > 0 ? p.dur : 999;
      if(p.b === 'Barrier') out.enemy.push({b:'Barrier', v:p.v, until, atk:p.atk, src:'boss:' + p.id, label:p.label});
      else if(p.b === 'DMG' && p.type === 'Debuff') out.enemy.push({b:'Vuln', v:p.v, vt:p.vt || 'all', until, src:'boss:' + p.id, label:p.label});
      else if(p.b === 'DamageImmune') out.enemy.push({b:'Immune', v:100, atk:p.atk, until, src:'boss:' + p.id, label:p.label});
      else if(p.b === 'ChainDMG') out.enemy.push({b:'ChainDMG', v:p.v, until, src:'boss:' + p.id, label:p.label});
      else if(p.b === 'ATK%' || p.b === 'MATK%') out.team.push({b:p.b, v:p.type === 'Debuff' ? -p.v : p.v, until, src:'boss:' + p.id, label:p.label});
      else if(p.b === 'CDMG' || p.b === 'ADMG' || p.b === 'CR') out.team.push({b:p.b, v:p.v, until, src:'boss:' + p.id, label:p.label});
    }
    return out;
  }

  function simulate(team, cfg, detail){
    const T = Math.max(1, cfg.turns || 1);
    const n = team.length;
    const st = {sp:cfg.spInf ? 999 : cfg.sp, chains:0, chainKeep:0};
    const boss = bossStates(cfg);
    const enemy = boss.enemy.slice();   // 敵人身上的狀態
    const teamMods = boss.team.slice(); // 全隊增益
    const unitMods = team.map(() => []);
    const nextMods = [];               // 給下一位出手隊友的增益
    const dots = [];
    const cdReady = team.map(() => 1);
    const stacks = {};
    let total = 0, spUsed = 0, spGain = 0, maxOne = 0;
    const per = team.map(() => ({dmg:0, dot:0, acts:0, burst:0}));
    const log = detail ? [] : null, notes = detail ? new Set() : null;

    const active = (m, t) => m.until >= t;
    const sumB = (list, b, t, dt) => list.reduce((s, m) => s + (m.b === b && active(m, t) && atkMatch(m.atk, dt) ? m.v : 0), 0);
    const stat = (i, b, t, dt) => sumB(teamMods, b, t, dt) + sumB(unitMods[i], b, t, dt);
    const enemyDebuffs = t => enemy.filter(m => active(m, t) && m.src && !m.src.startsWith('boss:') && m.b !== 'Barrier').length + dots.filter(d => d.until >= t).length;
    const unitBuffs = (i, t) => teamMods.filter(m => active(m, t)).length + unitMods[i].filter(m => active(m, t)).length;

    function put(list, m){
      const j = list.findIndex(x => x.src === m.src);
      if(j >= 0) list[j] = m; else list.push(m);
    }
    function condOk(c, cond, i, t){
      if(!cond) return true;
      switch(cond.t){
        case 'plusIsOpend': return cond.plusSource === 'burst' ? c._bl >= (cond.plusLevel || 1) : c._plusPot;
        case 'targetAmount': case 'perTarget': case 'perHitTargetDot': case 'isMainTarget': return true;
        case 'isUnderDot': case 'hitTargetUnderDot': return dots.some(d => d.until >= t);
        case 'isVulnerability': return enemy.some(m => m.b === 'Vuln' && active(m, t));
        case 'debuffCountThreshold': return enemyDebuffs(t) >= (cond.threshold || 0);
        case 'buffCountThreshold': return unitBuffs(i, t) >= (cond.threshold || 0);
        case 'chainOver': case 'over': return st.chains >= (cond.threshold || 0);
        case 'chainOver6': return st.chains >= 6;
        case 'under': return st.chains < (cond.threshold || 0);
        case 'targetIsLight': return cfg.enemy === 'Light';
        case 'targetIsATK': return cfg.bossAtk !== 'MATK';
        case 'perDebuff': case 'perBuff': case 'perStatusTotal': return true;
        case 'stateStackAtLeast': return Object.keys(stacks).some(k => k.startsWith(c.cid + ':') && stacks[k] >= (cond.threshold || 24));
        default: return !!cfg.cond;
      }
    }
    function countFor(cond, i, t){
      if(!cond) return 1;
      if(cond.t === 'perDebuff') return enemyDebuffs(t);
      if(cond.t === 'perBuff') return unitBuffs(i, t);
      if(cond.t === 'perStatusTotal') return dots.filter(d => d.until >= t && (!cond.dotType || d.type === cond.dotType)).length;
      return 1;
    }
    // 屬性、防禦、防護罩、弱點、易傷：每一擊共用
    function common(c, t, dt, kind){
      const E = cfg.enemy;
      let elem = 1;
      if(E && E !== 'None'){
        if(BEATS[c.el] === E) elem = 1 + (cfg.advP + c._admg + stat(c._i, 'ADMG', t, c.dt)) / 100;
        else elem = (BEATS[E] === c.el ? cfg.dis : 1) * (1 - (cfg.res || 0) / 100);
      }
      const pure = kind === 'fixed' || kind === 'pure' || kind === 'constant';
      const defDown = enemy.reduce((s, m) => s + (m.b === (c.dt === 'Magic' ? 'stat:MDEF' : 'stat:DEF') && active(m, t) ? m.v : 0), 0);
      const def = pure ? 1 : Math.max(0.1, Math.min(1, 1 - (Math.min(90, cfg.def) - defDown - 100 * deathK(t)) / 100));
      let barrier = 1;
      for(const m of enemy) if(m.b === 'Barrier' && active(m, t) && atkMatch(m.atk, c.dt)) barrier *= 1 - Math.min(99, m.v) / 100;
      if(enemy.some(m => m.b === 'Immune' && active(m, t) && atkMatch(m.atk, c.dt) && dots.some(d => d.until >= t))) barrier = 0;
      const vt = c.dt === 'Magic' ? 'magic' : 'physical';
      let vuln = 0;
      for(const m of enemy){
        if(m.b !== 'Vuln' || !active(m, t)) continue;
        const k = String(m.vt || 'all').toLowerCase();
        if(k === 'all' || k === 'general' || k === vt || (EL_KEY[k] && EL_KEY[k] === c.el) || (dt === 'dot' && k === 'dot')) vuln += m.v;
      }
      return {elem, def, barrier, vuln, wp:1 + (cfg.wp || 0) / 100};
    }
    function hitDamage(c, i, t, e, vals){
      // 這一擊的倍率
      let pct;
      const cond = condOk(c, e.cond, i, t);
      switch(e.mode){
        case 'boolean': case 'mainSubBoolean': pct = val(vals, cond ? e.tv : e.fv); break;
        case 'mainSub': case 'mainSubReduce': pct = val(vals, e.main ?? e.v); break;
        case 'increase': pct = val(vals, e.base) + val(vals, e.per) * countFor(e.cond, i, t); break;
        case 'chainBased': pct = st.chains >= (e.cond?.threshold || 0) ? val(vals, e.main) : val(vals, e.sub); break;
        case 'stack': pct = val(vals, e.v) + (e.stack ? val(vals, e.stack) * countFor(e.cond, i, t) : 0); break;
        default: if(!cond) return null; pct = val(vals, e.v);
      }
      let hits = Math.max(1, Math.round(val(vals, e.hits, 1)));
      if(e.counter || e.trig){ if(!cfg.cond) return null; hits = 1 }
      const kind = e.dt || 'normal';
      const scaleHp = kind === 'hp' || kind === 'hpShield' || e.scale === 'MAX_HP';
      const scaleEnemy = /ENEMY|TARGET/.test(String(e.scale || ''));
      const base = scaleEnemy ? 50000 : scaleHp ? Math.min(c._hp, 50000) : kind === 'constant' ? 1 : c._atk;
      const atkBuf = scaleHp || scaleEnemy || kind === 'constant' ? 0 : stat(i, c.dt === 'Magic' ? 'MATK%' : 'ATK%', t, c.dt) + 100 * deathK(t);
      // 致命率：基礎 0% 的角色不會暴擊；超過 100% 的部分以 1:6 轉成致命傷害（Compendium 傷害公式）
      const crAll = c._cr > 0 ? c._cr + stat(i, 'CR', t, c.dt) : 0;
      const cr = Math.min(100, Math.max(0, crAll)) / 100;
      const crit = kind === 'fixed' || kind === 'constant' ? 1 : 1 + cr * (c._cdmg + stat(i, 'CDMG', t, c.dt) + 6 * Math.max(0, crAll - 100)) / 100;
      const dk = deathK(t);
      const up = stat(i, 'DMG', t, c.dt) + 50 * dk;
      const chainAdd = 1 + stat(i, 'Chain', t, c.dt) + enemy.reduce((s, m) => s + (m.b === 'ChainTake' && active(m, t) ? m.v : 0), 0);
      const chainDmg = stat(i, 'ChainDMG', t, c.dt) + enemy.reduce((s, m) => s + (m.b === 'ChainDMG' && active(m, t) ? m.v : 0), 0);
      const cm = common(c, t, 'hit', kind);
      let sum = 0;
      for(let h = 0; h < hits; h++){
        const chainMul = 1 + (0.10 + chainDmg / 100) * Math.min(100, st.chains);
        sum += base * pct / 100 * (1 + atkBuf / 100) * crit * chainMul * (1 + (cm.vuln + up) / 100) * cm.elem * cm.def * cm.barrier * cm.wp;
        st.chains = Math.min(100, st.chains + chainAdd);
      }
      return {dmg:sum, pct, hits, base, atkBuf, crit, up, vuln:cm.vuln, elem:cm.elem, def:cm.def, barrier:cm.barrier, wp:cm.wp, kind};
    }
    function applyMod(c, i, t, e, vals, idx, srcKey){
      if(!condOk(c, e.cond, i, t)) return;
      if(e.role === 'shield' || e.b === 'Barrier' || e.b === 'Shield%') return;
      let v = e.mode === 'boolean' ? val(vals, condOk(c, e.cond, i, t) ? e.tv : e.fv) : val(vals, e.v);
      const dur = Math.max(1, Math.round(val(vals, e.dur, 1)));
      const until = t + dur - 1;
      const src = srcKey || c.cid + ':' + idx;
      if(e.mode === 'stack'){
        const add = e.n != null ? val(vals, e.n, 1) : countFor(e.cond, i, t);
        stacks[src] = Math.min(e.max || 99, (stacks[src] || 0) + add);
        v = val(vals, e.base) + val(vals, e.stack ?? e.v) * stacks[src];
      }
      let b = e.b, list;
      if(e.role === 'deal' && e.vt && e.vt !== 'all'){ if(e.vt === 'dot') b = 'DotUp'; else return }
      if(b && b.startsWith('stat:')){
        if(e.tgt !== 'enemy') return;
        b = b === 'stat:DEF' ? 'stat:DEF' : b === 'stat:MDEF' ? 'stat:MDEF' : null;
        if(!b) return;
        put(enemy, {b, v:Math.abs(v), until, src}); return;
      }
      if(b === 'DMG' && e.role === 'take'){ if(e.tgt === 'enemy' || e.side === 'enemy') put(enemy, {b:'Vuln', v, vt:e.vt || 'all', until, src}); return }
      if(b === 'Chain' && e.role === 'take'){ put(enemy, {b:'ChainTake', v, until, src}); return }
      if(b === 'ChainDMG' && e.tgt === 'enemy'){ put(enemy, {b:'ChainDMG', v, until, src}); return }
      if(e.tgt === 'self') list = unitMods[i];
      else if(e.tgt === 'team') list = teamMods;
      else if(e.tgt === 'next'){ nextMods.push({b, v, dur, atk:e.atk, src}); return }
      else return;
      put(list, {b, v, until, atk:e.atk, src});
    }

    // 出手順序：先回 SP 的輔助、再其他輔助、最後輸出（單人輸出低的先出手，讓高的吃到連鎖）
    const order = team.map((c, i) => i).sort((a, b) => (team[a]._ord - team[b]._ord) || ((team[a]._solo || 0) - (team[b]._solo || 0)));
    for(const i of order) team[i]._i = i;

    // 一次出手的所有效果（服裝、召喚物、盟友共用）。key 用來區分效果來源
    function runEffects(c, i, t, vals, ef, key, spawn){
      let dealt = 0, hitInfo = null;
      const srcOf = idx => key + ':' + idx;
      ef.forEach((e, idx) => { if(PRE.has(e.when) && e.k === 'mod') applyMod(c, i, t, e, vals, idx, srcOf(idx)) });
      ef.forEach(e => {
        if(!PRE.has(e.when)) return;
        if(e.k === 'remove' && condOk(c, e.cond, i, t) && e.tgt === 'enemy'){ for(let j = enemy.length - 1; j >= 0; j--) if(enemy[j].b === 'Barrier' && enemy[j].src.startsWith('boss:') && !enemy[j].fixed) enemy.splice(j, 1) }
        if(e.k === 'extend' && condOk(c, e.cond, i, t)){ const v = val(vals, e.v); for(const m of [...unitMods[i], ...teamMods]) if(m.until >= t) m.until += v }
        if(e.k === 'chainKeep') st.chainKeep = t + Math.max(1, Math.round(val(vals, e.dur, 1)));
      });
      let hitsDone = 0;
      for(const e of ef){
        if(e.k !== 'dmg' || e.dot || !(HIT.has(e.when) || (TRIG.has(e.when) && cfg.cond))) continue;
        if(cfg.only && c.dt !== cfg.only) continue;
        const r = hitDamage(c, i, t, e, vals);
        if(!r) continue;
        dealt += r.dmg; hitsDone += r.hits; if(!hitInfo || r.dmg > hitInfo.dmg) hitInfo = r;
      }
      // 惡夢（索妮亞）：標記期間，其他隊友每次攻擊命中首領，標記者追加一次傷害
      if(hitsDone) for(const m of marks){
        if(m.until < t || m.c === c) continue;
        const r = hitDamage(m.c, m.i, t, {mode:'single', v:m.pct, hits:1, dt:'normal'}, {});
        if(r){ per[m.i].dmg += r.dmg; total += r.dmg }
      }
      // 自身每一擊累積連鎖時疊加的增益（盧班希亞・海洋先鋒的加速）
      ef.forEach((e, idx) => { if(e.k === 'mod' && e.when === 'onOwnerHitChainGain' && hitsDone) applyMod(c, i, t, {...e, n:hitsDone}, vals, idx, srcOf(idx)) });
      ef.forEach(e => { if(e.k === 'dmg' && e.when === 'onAllyHitMarkedCell' && hitsDone) marks.push({c, i, pct:val(vals, e.v), until:t + Math.max(1, Math.round(val(vals, 'VALUE2', 2))) - 1}) });
      ef.forEach((e, idx) => {
        if(e.k === 'mod' && (POST.has(e.when) || HIT.has(e.when))) applyMod(c, i, t, e, vals, idx, srcOf(idx));
        if(e.k === 'summon' && spawn && condOk(c, e.cond, i, t)) spawn();
        if(e.k === 'sp' && (POST.has(e.when) || HIT.has(e.when)) && condOk(c, e.cond, i, t) && !cfg.spInf){
          const g = e.mode === 'increase' ? val(vals, e.base) + val(vals, e.per) * countFor(e.cond, i, t) : val(vals, e.v);
          const s = (e.op === 'minus' ? -1 : 1) * g;
          st.sp = Math.max(0, Math.min(cfg.maxSp || 999, st.sp + s)); if(s > 0) spGain += s;
        }
        if(e.k === 'cd' && condOk(c, e.cond, i, t)){
          const g = val(vals, e.v ?? e.base);
          if(e.tgt === 'next'){ const nx = order[order.indexOf(i) + 1]; if(nx != null) cdReady[nx] = Math.max(1, cdReady[nx] - g) }
          else if(e.tgt === 'all' && e.op === 'set'){ for(let j = 0; j < n; j++) cdReady[j] = Math.min(cdReady[j], t + 1) }
        }
        if(e.k === 'dmg' && e.dot && condOk(c, e.cond, i, t) && !(cfg.only && c.dt !== cfg.only)){
          const dur = Math.max(1, Math.round(val(vals, e.dot.dur, 1)));
          const k = e.dot.per === 'perHit' ? Math.max(1, Math.round(val(vals, e.hits, 1))) : 1;
          const pct = val(vals, e.v);
          const kind = e.dt || 'normal';
          const base = /hp/i.test(kind) ? Math.min(c._hp, 50000) : c._atk * (1 + (stat(i, c.dt === 'Magic' ? 'MATK%' : 'ATK%', t, c.dt) + 100 * deathK(t)) / 100);
          for(let q = 0; q < k; q++){
            const cnt = dots.filter(d => d.src === srcOf(idx) && d.until >= t).length;
            if(e.max && cnt >= e.max) break;
            dots.push({c, i, src:srcOf(idx), type:e.dot.type, pct, base, until:t + dur - 1, from:t});
          }
        }
      });
      return {dealt, hitInfo};
    }

    // 召喚物：用召喚者的數值，效果與等級數值是召喚物自己的
    const pending = [], stays = {}, marks = [];
    const summonUnit = (c, s) => Object.assign(Object.create(c), {cid:c.cid + '>' + s.id, ef:s.ef, _label:s.n});
    // 公會盟友蘭斯洛特：從設定的回合起可用 6 回合，第一次用「救贖之擊」（易傷 200%），之後用「阿隆戴特的狂潮」
    const H = cfg.helper && cfg.helper.data ? cfg.helper : null;
    const hi = n; unitMods[hi] = []; per[hi] = {dmg:0, dot:0, acts:0, burst:0};
    let hUnit = null, hCd = {};
    if(H){
      const lv = Math.max(1, Math.min(5, H.lv || 5)) - 1;
      hUnit = {cid:'Lancelot', el:'None', dt:'Physical', _atk:H.data.atk[lv], _hp:0, _cr:0, _cdmg:0, _admg:0, _i:hi, _label:H.data.n, _lv:lv};
    }
    const act = (u, i, t, vals, ef, key) => {
      const r = runEffects(u, i, t, vals, ef, key);
      per[i].dmg += r.dealt; total += r.dealt; if(r.dealt > maxOne) maxOne = r.dealt;
      if(detail) log.push({t, c:u, label:u._label, dmg:r.dealt, cost:0, bl:0, hit:r.hitInfo, chains:st.chains});
    };

    for(let t = 1; t <= T; t++){
      if(t > 1){
        if(!cfg.spInf) st.sp = Math.min(cfg.maxSp || 999, st.sp + (cfg.spRec || 0));
        if(!(st.chainKeep >= t)) st.chains = 0;
      }
      // 盟友先出手（易傷給全隊吃）
      if(hUnit && t >= H.from && t < H.from + 6){
        const sk = H.data.skills, s1 = sk[0], s2 = sk[1];
        const use = (hCd[s1.id] || 0) <= t ? s1 : s2;
        if(use){ hCd[use.id] = t + (use.cd[hUnit._lv] || 1); act(hUnit, hi, t, use.lvv[hUnit._lv] || {}, use.ef, 'H:' + use.id); per[hi].acts++ }
      }
      // 服裝技能優先：先替這回合能出手的隊友保留 SP，剩下的才依出手順序開爆發
      const acts = new Set(); let reserve = 0;
      for(const i of order){ if(cdReady[i] > t) continue; const cost = cfg.spInf ? 0 : Math.max(0, team[i].sp); if(reserve + cost <= st.sp){ acts.add(i); reserve += cost } }
      for(const i of order){
        const c = team[i];
        if(cdReady[i] > t) continue;
        const cost = cfg.spInf ? 0 : Math.max(0, c.sp);
        if(!acts.has(i) || cost > st.sp) { if(detail) log.push({t, c, skip:'SP 不足'}); continue }
        st.sp -= cost; spUsed += cost; reserve -= cost;
        // 爆發：照設定的階段，只用保留給後面隊友之外的 SP
        let bl = 0;
        while(bl < c._burstMax){ const need = cfg.spInf ? 0 : (c.bursts[bl].sp || 0); if(need > st.sp - reserve) break; st.sp -= need; spUsed += need; bl++ }
        c._bl = bl; per[i].burst = Math.max(per[i].burst, bl);
        const vals = c._valsB[bl];
        // 上一位隊友給的「下一位」增益
        while(nextMods.length){ const m = nextMods.shift(); put(unitMods[i], {b:m.b, v:m.v, until:t + m.dur - 1, atk:m.atk, src:m.src}) }
        const spawn = () => {
          for(const s of c.summons || []){
            const u = summonUnit(c, s), sv = s.lvv[Math.max(0, Math.min(5, c.lv ?? 5))] || {};
            if(s.stay) stays[u.cid] = {u, i, vals:sv, sp:s.sp || 0, cd:s.cd || 1, ready:t};
            else for(let q = 0; q < (s.count || 1); q++) pending.push({u, i, vals:sv});
          }
        };
        const r = runEffects(c, i, t, vals, c.ef || [], c.cid, spawn);
        cdReady[i] = t + (cfg.noCd ? 1 : Math.max(1, c.cd ?? 0));
        per[i].dmg += r.dealt; per[i].acts++;
        total += r.dealt; if(r.dealt > maxOne) maxOne = r.dealt;
        if(detail) log.push({t, c, dmg:r.dealt, cost, bl, hit:r.hitInfo, chains:st.chains});
      }
      // 召喚物：這回合召喚的自爆型召喚物在隊伍之後出手一次；常駐型每回合花 SP 出手
      while(pending.length){ const p = pending.shift(); act(p.u, p.i, t, p.vals, p.u.ef, p.u.cid) }
      for(const k in stays){
        const s = stays[k];
        if(s.ready > t) continue;
        // 常駐召喚物是玩家自己決定要不要用：效果沒用（屬性傷害只在屬性優勢時有效）或會讓下回合隊友 SP 不夠就不用
        const useful = s.u.ef.some(e => e.k === 'dmg' || (e.k === 'mod' && (e.b !== 'ADMG' || team.some(c => BEATS[c.el] === cfg.enemy))));
        if(!useful) continue;
        if(!cfg.spInf){
          const need = order.reduce((a, j) => a + (cdReady[j] <= t + 1 ? Math.max(0, team[j].sp) : 0), 0);
          if(st.sp < s.sp || st.sp - s.sp + (cfg.spRec || 0) < Math.min(need, cfg.maxSp || 999)) continue;
          st.sp -= s.sp; spUsed += s.sp;
        }
        s.ready = t + Math.max(1, s.cd);
        act(s.u, s.i, t, s.vals, s.u.ef, s.u.cid);
      }
      // 回合結束：持續傷害
      for(const d of dots){
        if(d.until < t || d.from > t) continue;
        const c = d.c;
        const dotUp = stat(d.i, 'DMG', t, c.dt) + stat(d.i, 'DotUp', t, c.dt) + 50 * deathK(t);
        const cm = common(c, t, 'dot', 'normal');
        const v = d.base * d.pct / 100 * (1 + (cm.vuln + dotUp) / 100) * cm.elem * cm.def * cm.barrier;
        per[d.i].dot += v; total += v;
      }
      if(detail) log.push({t, end:true, sp:st.sp});
    }
    if(!detail) return total;
    return {total, per, log, spUsed, spGain, seq:order.map(i => team[i]), maxOne, helper:H ? per[hi].dmg + per[hi].dot : 0, helperActs:per[hi].acts};
  }
  return {simulate, bossStates};
})();
