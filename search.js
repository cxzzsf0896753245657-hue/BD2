/* ---------- 隊伍搜尋（分數一律由 engine.js 逐回合模擬） ---------- */
/* 1. 集束搜尋：從全部服裝一次加一人，每步留最好的 40 組
   2. 前段中差異夠大的隊伍做局部改良：換一人、調整出手順序、換爆發的 SP 分配方式，再試同時換兩人，直到不能更好
   結果：[{score, team（出手順序）, policy}]，前五名是成員不同的隊伍 */
const BEAM = 40, POLISH = 6, PAIR = 36, LEAD = 14;
function solve(cfg, pool){
  const reqE = cfg.req ? Object.entries(cfg.req) : [];
  const lent = c => cfg.borrow && !cfg.owned.has(c.id);
  for(const c of pool) c._solo = SIM.simulate([c], cfg);
  // 預設出手順序：回 SP 的輔助、其他輔助、輸出（單人輸出低的先，讓高的吃到連鎖）
  const byOrder = (a, b) => a._ord - b._ord || a._solo - b._solo;
  let size = Math.min(cfg.size, cfg.sameCh ? pool.length : new Set(pool.map(c => c.ch)).size), tried = 0;
  const lack = (team, extra = 0) => reqE.reduce((s, [e, n]) => s + Math.max(0, n - team.filter(c => c.el === e).length), 0) > size - team.length + extra;
  const canAdd = (team, c) => !team.includes(c) && (cfg.sameCh || !team.some(p => p.ch === c.ch)) && !(lent(c) && team.filter(lent).length >= 2);
  const keyOf = team => team.map(c => c.id).sort().join('|');
  const found = new Map();   // 隊伍成員 → 目前最好的結果
  const sim = (team, policy) => { tried++; const score = SIM.simulate(team, cfg, false, policy);
    if(team.length === size){ const k = keyOf(team), o = found.get(k); if(!o || score > o.score) found.set(k, {score, team, policy}) }
    return score };
  const beamRun = k => {
    let beam = [[]];
    for(let step = 0; step < size; step++){
      const next = new Map();
      for(const team of beam) for(const c of pool){
        if(!canAdd(team, c)) continue;
        const t2 = [...team, c].sort(byOrder);
        if(reqE.length && lack(t2)) continue;
        const key = keyOf(t2); if(next.has(key)) continue;
        tried++; next.set(key, [SIM.simulate(t2, k), t2]);
      }
      beam = [...next.values()].sort((a, b) => b[0] - a[0]).slice(0, BEAM).map(x => x[1]);
      if(step === size - 1) for(const [, t2] of [...next.values()].sort((a, b) => b[0] - a[0]).slice(0, 400)) sim(t2, 0);
    }
  };
  beamRun(cfg);
  // 出手多次時，先把「只出手一次」的冠軍找出來當起點之一
  const one = cfg.turns > 1 ? solve({...cfg, turns:1}, pool) : null;
  if(one){ tried += one.tried; for(const r of one.best) sim(r.team, r.policy); for(const c of pool) c._solo = SIM.simulate([c], cfg) }
  if(!found.size) return {best:[], size, tried};
  const ranked = () => [...found.values()].sort((a, b) => b.score - a.score);
  // 只調整出手順序與爆發分配
  const reorder = r => {
    let cur = r, better = true;
    while(better){
      better = false;
      for(let p = 0; p < (cfg.spInf ? 1 : 4); p++) if(p !== cur.policy){ const s = sim(cur.team, p); if(s > cur.score * 1.000001){ cur = {score:s, team:cur.team, policy:p}; better = true } }
      for(let i = 0; i < size; i++) for(let j = 0; j < size; j++) if(i !== j){
        const t2 = cur.team.slice(); t2.splice(j, 0, ...t2.splice(i, 1));
        const s = sim(t2, cur.policy); if(s > cur.score * 1.000001){ cur = {score:s, team:t2, policy:cur.policy}; better = true }
      }
    }
    return cur;
  };
  const swap = (r, ps = [r.policy]) => {
    let best = r;
    for(let i = 0; i < size; i++){
      const rest = r.team.filter((_, j) => j !== i);
      for(const c of pool){
        if(c === r.team[i] || !canAdd(rest, c)) continue;
        const t2 = r.team.slice(); t2[i] = c;
        if(reqE.length && lack(t2)) continue;
        for(const p of ps){ const s = sim(t2, p); if(s > best.score * 1.000001) best = {score:s, team:t2, policy:p} }
      }
    }
    return best;
  };
  // 同時換兩人：只從「出現在好隊伍裡」的服裝挑
  const swap2 = r => {
    const top = new Map();
    for(const x of found.values()) for(const c of x.team) if(x.score > (top.get(c) || 0)) top.set(c, x.score);
    const cand = [...top].sort((a, b) => b[1] - a[1]).slice(0, PAIR).map(x => x[0]);
    let best = r;
    for(let i = 0; i < size; i++) for(let j = i + 1; j < size; j++){
      const rest = r.team.filter((_, k) => k !== i && k !== j);
      for(const c of cand){
        if(!canAdd(rest, c)) continue;
        const r1 = [...rest, c];
        for(const d of cand){
          if(d === c || !canAdd(r1, d)) continue;
          const t2 = r.team.slice(); t2[i] = c; t2[j] = d;
          if(reqE.length && lack(t2)) continue;
          const s = sim(t2, r.policy); if(s > best.score * 1.000001) best = {score:s, team:t2, policy:r.policy};
        }
      }
    }
    return best;
  };
  const done = new Set();
  const climb = r => {
    let cur = reorder(r);
    while(!done.has(keyOf(cur.team))){ done.add(keyOf(cur.team)); const n = swap(cur); if(n === cur) break; cur = reorder(n) }
    return cur;
  };
  // 起點至少差兩人，免得都收斂到同一隊
  const starts = [];
  for(const r of ranked()){ if(starts.every(x => r.team.filter(c => !x.team.includes(c)).length >= Math.min(2, size))) starts.push(r); if(starts.length >= POLISH) break }
  // 再以每個主力輸出（單人輸出前 LEAD 名）各組一隊當起點，補上集束搜尋太早淘汰的核心
  const lead = pool.filter(c => c._ord === 2).sort((a, b) => b._solo - a._solo).slice(0, LEAD);
  for(const c of lead){
    const have = ranked().find(r => r.team.includes(c)); if(have){ starts.push(have); continue }
    const t0 = ranked()[0].team; let best = null;
    for(let i = 0; i < size; i++){ const rest = t0.filter((_, j) => j !== i); if(!canAdd(rest, c)) continue;
      const t2 = [...rest, c].sort(byOrder); if(reqE.length && lack(t2)) continue; const v = sim(t2, 0); if(!best || v > best.score) best = {score:v, team:t2, policy:0} }
    if(best) starts.push(best);
  }
  if(one) starts.push(...one.best.slice(0, 2).map(r => found.get(keyOf(r.team))));
  starts.forEach(climb);
  for(let k = 0; k < 4 && size > 1; k++){ const cur = ranked()[0]; let n = cfg.spInf ? cur : swap(cur, [0, 1, 2]); if(n === cur) n = swap2(cur); if(n.score <= cur.score * 1.000001) break; climb(n) }
  // 前段隊伍各自調好順序再排前五名
  for(let k = 0; k < 2; k++) ranked().slice(0, 10).forEach(reorder);
  return {best:ranked().slice(0, 5), size, tried};
}

/* 換服裝出手：同一角色每次出手可以換另一套（各自算冷卻）。搜尋的對象是「行動表」：
   rows[第幾次出手] = [[隊員編號, 服裝或 null（這次不出手）], …]，順序就是那次的出手順序
   1. 起點：只出手一次時的最佳隊伍
   2. 改良：換某人某次的服裝、調整某次的順序、換 SP 分配方式、整個換角色（換上去後逐次挑最好的服裝）
   3. 把目前最好的隊伍隨機換掉 2～4 個角色再改良一次，反覆做到連續 STALL 次沒有進步；最後試一次改兩格
      先從幾個不同起點各做一小段，再從最好的那個做到底，免得卡在同一種打法；整套用 TASKS 個種子各做一次，取最好的
   亂數種子固定，同樣的設定一定得到同樣的結果。寫成 generator，讓畫面在計算中不會卡住，每次 yield 回報進度 */
const STALL = 14, MAX_ROUNDS = 60, CHAIN_STALL = 7, ACTIVE = 40, TASKS = 4;
function* solveSwap(cfg, pool, seed = 0){
  const base = solve({...cfg, turns:1}, pool), {size} = base; let {tried} = base;
  if(!base.best.length) return base;
  const N = cfg.turns, EPS = 1.000001, reqE = cfg.req ? Object.entries(cfg.req) : [];
  const byCh = new Map(); for(const c of pool){ if(!byCh.has(c.ch)) byCh.set(c.ch, []); byCh.get(c.ch).push(c) }
  const isLent = c => cfg.borrow && !cfg.owned.has(c.id);
  const lentOk = (team, rows) => { if(!cfg.borrow) return true; const s = new Set(); for(const r of rows) for(const [i, c] of r) if(c && isLent(c)) s.add(i); return s.size <= 2 };
  const reqOk = team => reqE.every(([e, n]) => team.filter(c => c.el === e).length >= n);
  const act = r => r.filter(x => x[1]);
  const found = new Map();
  const evalS = (team, rows, policy) => { tried++; return SIM.simulate(team, cfg, false, policy, rows.map(act)) };
  const keep = st => { const k = st.team.map(c => c.ch).sort().join('|'), o = found.get(k); if(!o || st.score > o.score) found.set(k, st); return st };
  const withRow = (rows, k, r) => { const o = rows.slice(); o[k] = r; return o };
  const setCell = (row, i, c) => row.map(x => x[0] === i ? [i, c] : x);
  const opts = (st, i) => [null, ...byCh.get(st.team[i].ch)];
  const cellOf = (st, k, i) => st.rows[k].find(x => x[0] === i)[1];
  // 試一個新行動表，比較好就換過去
  const attempt = (st, rows, policy = st.policy) => { if(!lentOk(st.team, rows)) return st; const v = evalS(st.team, rows, policy); return v > st.score * EPS ? {score:v, team:st.team, rows, policy} : st };
  function tune(st){
    for(;;){
      const s0 = st;
      for(let k = 0; k < N; k++) for(let i = 0; i < size; i++) for(const c of opts(st, i)) if(c !== cellOf(st, k, i)) st = attempt(st, withRow(st.rows, k, setCell(st.rows[k], i, c)));
      for(let k = 0; k < N; k++) for(let a = 0; a < size; a++) for(let b = 0; b < size; b++) if(a !== b && st.rows[k][a][1]){ const r = st.rows[k].slice(); r.splice(b, 0, ...r.splice(a, 1)); st = attempt(st, withRow(st.rows, k, r)) }
      for(let p = 0; p < 4; p++) if(p !== st.policy) st = attempt(st, st.rows, p);
      if(st.score <= s0.score * EPS) return keep(st);
    }
  }
  // 一次改兩格：同一次出手的兩個人，或同一個人的兩次出手（例如把大招從第 1 次挪到第 2 次）
  function pairs(st){
    for(let k = 0; k < N; k++) for(let i = 0; i < size; i++) for(const c of opts(st, i)){
      if(c === cellOf(st, k, i)) continue;
      const r1 = withRow(st.rows, k, setCell(st.rows[k], i, c));
      for(let j = i + 1; j < size; j++) for(const d of opts(st, j)) if(d !== cellOf(st, k, j)){ const n = attempt(st, withRow(r1, k, setCell(r1[k], j, d))); if(n !== st) return n }
      for(let q = k + 1; q < N; q++) for(const d of opts(st, i)) if(d !== cellOf(st, q, i)){ const n = attempt(st, withRow(r1, q, setCell(r1[q], i, d))); if(n !== st) return n }
    }
    return st;
  }
  // 把第 i 位換成另一個角色：每次出手逐一挑讓總傷害最高的服裝與位置（原位、最前、最後）
  function replace(st, i, ch){
    const cs = byCh.get(ch), team = st.team.slice(); team[i] = cs[0];
    if(!reqOk(team)) return null;
    let rows = st.rows.map(r => setCell(r, i, null)), score = evalS(team, rows, st.policy);
    for(let k = 0; k < N; k++){
      let best = null;
      for(const c of cs){
        const at = setCell(rows[k], i, c), rest = at.filter(x => x[0] !== i), me = [i, c];
        for(const r of N > 3 ? [c._ord < 2 ? [me, ...rest] : at] : c._ord < 2 ? [at, [me, ...rest]] : [at, [...rest, me]]){
          const rr = withRow(rows, k, r); if(!lentOk(team, rr)) continue;
          const v = evalS(team, rr, st.policy); if(v > score * EPS){ score = v; best = rr }
        }
      }
      if(best) rows = best;
    }
    return {score, team, rows, policy:st.policy};
  }
  // 每個角色換上去最多能讓總傷害變成幾倍；第一段做完後只試前 ACTIVE 名，再隨機加幾名
  const worth = new Map(); let active = [...byCh.keys()];
  const done = new Set();
  function* climb(st){
    st = tune(st);
    for(;;){
      const key = st.team.map(c => c.ch).sort().join('|'); if(done.has(key)) return st; done.add(key);
      // 逐位換：每一位找到最好的替換就先換上去，整輪都沒進步才停
      const s0 = st;
      for(let i = 0; i < size; i++){
        let best = st;
        for(const ch of active){
          if(st.team.some(c => c.ch === ch)) continue;
          const n = replace(st, i, ch); if(!n) continue;
          const g = n.score / st.score; if(g > (worth.get(ch) || 0)) worth.set(ch, g);
          if(n.score > st.score * 0.9) keep(n);
          if(n.score > best.score * EPS) best = n;
        }
        st = best; yield;
      }
      if(st === s0) return st;
      st = tune(st);
    }
  }
  const ranked = () => [...found.values()].sort((a, b) => b.score - a.score);
  const result = () => ({best:ranked().slice(0, 5).map(st => ({score:st.score, team:st.team, policy:st.policy, sched:st.rows.map(act)})), size, tried});
  let sd = 20261222 + seed * 7919; const rnd = n => (sd = sd * 16807 % 2147483647) % n;
  const chs = [...byCh.keys()];
  function perturb(st, m){
    for(let z = 0; z < m; z++){
      const free = chs.filter(ch => !st.team.some(c => c.ch === ch)); if(!free.length) break;
      const n = replace(st, rnd(size), free[rnd(free.length)]); if(n && n.score >= 0) st = n;
    }
    return st;
  }
  const r0 = base.best[0], start = {score:0, team:r0.team, policy:r0.policy, rows:Array.from({length:N}, () => r0.team.map((c, i) => [i, c]))};
  start.score = evalS(start.team, start.rows, start.policy);
  const refresh = () => { const l = chs.slice().sort((a, b) => (worth.get(b) || 0) - (worth.get(a) || 0)); active = l.slice(0, ACTIVE); for(let z = 0; z < 8 && l.length > ACTIVE; z++) active.push(l[ACTIVE + rnd(l.length - ACTIVE)]) };
  const CHAINS = N > 4 ? 3 : 4; let part = 0;
  function* chain(top, limit){
    let stall = 0;
    for(let q = 0; q < MAX_ROUNDS && stall < limit; q++){
      refresh();
      yield {done:(part + stall / limit * (part < CHAINS ? 1 : 2)) / (CHAINS + 2), result};
      const n = yield* climb(perturb(top, 2 + q % 3));
      if(n.score > top.score * EPS){ top = n; stall = 0 } else stall++;
    }
    part++; return top;
  }
  let top = null;
  for(let z = 0; z < CHAINS; z++){
    active = chs; const t = yield* chain(yield* climb(z || seed ? perturb(start, size * 3) : start), CHAIN_STALL);
    if(!top || t.score > top.score) top = t;
  }
  top = yield* chain(top, STALL);
  for(let q = 0; q < 6; q++){ const cur = ranked()[0], n = pairs(cur); yield; if(n === cur) break; yield* climb(n) }
  for(let q = 0; q < 2; q++) for(const st of ranked().slice(0, 8)){ tune(st); yield }
  return result();
}
// 合併各組結果：成員（角色）相同的只留分數最高的
function mergeBest(list){
  const m = new Map();
  for(const r of list) for(const x of r.best){ const k = x.team.map(c => c.ch).sort().join('|'), o = m.get(k); if(!o || x.score > o.score) m.set(k, x) }
  return {best:[...m.values()].sort((a, b) => b.score - a.score).slice(0, 5), size:list[0].size, tried:list.reduce((s, r) => s + r.tried, 0)};
}
