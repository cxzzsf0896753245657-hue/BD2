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
      const def = pure ? 1 : Math.max(0.1, Math.min(1, 1 - Math.min(90, cfg.def - defDown) / 100));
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
      const atkBuf = scaleHp || scaleEnemy || kind === 'constant' ? 0 : stat(i, c.dt === 'Magic' ? 'MATK%' : 'ATK%', t, c.dt);
      const cr = Math.min(100, c._cr + stat(i, 'CR', t, c.dt)) / 100;
      const crit = kind === 'fixed' || kind === 'constant' ? 1 : 1 + cr * (c._cdmg + stat(i, 'CDMG', t, c.dt)) / 100;
      const up = stat(i, 'DMG', t, c.dt);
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
    function applyMod(c, i, t, e, vals, idx){
      if(!condOk(c, e.cond, i, t)) return;
      if(e.role === 'shield' || e.b === 'Barrier' || e.b === 'Shield%') return;
      let v = e.mode === 'boolean' ? val(vals, condOk(c, e.cond, i, t) ? e.tv : e.fv) : val(vals, e.v);
      const dur = Math.max(1, Math.round(val(vals, e.dur, 1)));
      const until = t + dur - 1;
      const src = c.cid + ':' + idx;
      if(e.mode === 'stack'){
        const add = e.n != null ? val(vals, e.n, 1) : countFor(e.cond, i, t);
        stacks[src] = Math.min(e.max || 99, (stacks[src] || 0) + add);
        v = val(vals, e.base) + val(vals, e.stack ?? e.v) * stacks[src];
      }
      let b = e.b, list;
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

    for(let t = 1; t <= T; t++){
      if(t > 1){
        if(!cfg.spInf) st.sp = Math.min(cfg.maxSp || 999, st.sp + (cfg.spRec || 0));
        if(!(st.chainKeep >= t)) st.chains = 0;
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
        const ef = c.ef || [];
        let dealt = 0, hitInfo = null;
        ef.forEach((e, idx) => { if(PRE.has(e.when) && e.k === 'mod') applyMod(c, i, t, e, vals, idx) });
        ef.forEach((e, idx) => {
          if(!PRE.has(e.when)) return;
          if(e.k === 'remove' && condOk(c, e.cond, i, t) && e.tgt === 'enemy'){ for(let j = enemy.length - 1; j >= 0; j--) if(enemy[j].b === 'Barrier' && enemy[j].src.startsWith('boss:') && !enemy[j].fixed) enemy.splice(j, 1) }
          if(e.k === 'extend' && condOk(c, e.cond, i, t)){ const v = val(vals, e.v); for(const m of [...unitMods[i], ...teamMods]) if(m.until >= t) m.until += v }
          if(e.k === 'chainKeep') st.chainKeep = t + Math.max(1, Math.round(val(vals, e.dur, 1)));
        });
        for(const e of ef){
          if(e.k !== 'dmg' || e.dot || !(HIT.has(e.when) || (TRIG.has(e.when) && cfg.cond))) continue;
          if(!deals(c, cfg)) continue;
          const r = hitDamage(c, i, t, e, vals);
          if(!r) continue;
          dealt += r.dmg; if(!hitInfo || r.dmg > hitInfo.dmg) hitInfo = r;
        }
        ef.forEach((e, idx) => {
          if(e.k === 'mod' && (POST.has(e.when) || HIT.has(e.when))) applyMod(c, i, t, e, vals, idx);
          if(e.k === 'sp' && (POST.has(e.when) || HIT.has(e.when)) && condOk(c, e.cond, i, t) && !cfg.spInf){
            const g = e.mode === 'increase' ? val(vals, e.base) + val(vals, e.per) * countFor(e.cond, i, t) : val(vals, e.v);
            const s = (e.op === 'minus' ? -1 : 1) * g;
            st.sp = Math.max(0, Math.min(cfg.maxSp || 999, st.sp + s)); if(s > 0) spGain += s;
          }
          if(e.k === 'cd' && condOk(c, e.cond, i, t)){
            const g = val(vals, e.v ?? e.base);
            if(e.tgt === 'next'){ const nx = order[order.indexOf(i) + 1]; if(nx != null) cdReady[nx] = Math.max(1, cdReady[nx] - g) }
          }
          if(e.k === 'dmg' && e.dot && condOk(c, e.cond, i, t) && deals(c, cfg)){
            const dur = Math.max(1, Math.round(val(vals, e.dot.dur, 1)));
            const k = e.dot.per === 'perHit' ? Math.max(1, Math.round(val(vals, e.hits, 1))) : 1;
            const pct = val(vals, e.v);
            const kind = e.dt || 'normal';
            const base = /hp/i.test(kind) ? Math.min(c._hp, 50000) : c._atk * (1 + stat(i, c.dt === 'Magic' ? 'MATK%' : 'ATK%', t, c.dt) / 100);
            for(let q = 0; q < k; q++){
              const cnt = dots.filter(d => d.src === c.cid + ':' + idx && d.until >= t).length;
              if(e.max && cnt >= e.max) break;
              dots.push({c, i, src:c.cid + ':' + idx, type:e.dot.type, pct, base, until:t + dur - 1, from:t, up:stat(i, 'DMG', t, c.dt)});
            }
          }
        });
        const cd = c.cd ?? 0;
        cdReady[i] = t + Math.max(1, cd);
        per[i].dmg += dealt; per[i].acts++;
        total += dealt; if(dealt > maxOne) maxOne = dealt;
        if(detail) log.push({t, c, dmg:dealt, cost, bl, hit:hitInfo, chains:st.chains});
      }
      // 回合結束：持續傷害
      for(const d of dots){
        if(d.until < t || d.from > t) continue;
        const c = d.c;
        const dotUp = stat(d.i, 'DMG', t, c.dt);
        const cm = common(c, t, 'dot', 'normal');
        const v = d.base * d.pct / 100 * (1 + (cm.vuln + dotUp) / 100) * cm.elem * cm.def * cm.barrier;
        per[d.i].dot += v; total += v;
      }
      if(detail) log.push({t, end:true, sp:st.sp});
    }
    if(!detail) return total;
    return {total, per, log, spUsed, spGain, seq:order.map(i => team[i]), maxOne};
  }
  return {simulate, bossStates};
})();
