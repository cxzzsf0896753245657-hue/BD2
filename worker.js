/* 背景搜尋：收到 {cfg, pool, seed}，回報進度與結果（服裝用 pool 的索引傳回去） */
importScripts('engine.js', 'search.js');
const pack = (r, pool) => { const ix = new Map(pool.map((c, i) => [c, i]));
  return {size:r.size, tried:r.tried, best:r.best.map(x => ({score:x.score, policy:x.policy, team:x.team.map(c => ix.get(c)), sched:x.sched?.map(row => row.map(([i, c]) => [i, ix.get(c)]))}))} };
onmessage = ({data:{cfg, pool, seed}}) => {
  const g = solveSwap(cfg, pool, seed); let last = 0;
  for(;;){
    const x = g.next();
    if(x.done){ postMessage({seed, done:1, end:true, r:pack(x.value, pool)}); return }
    if(x.value && Date.now() - last > 400){ last = Date.now(); postMessage({seed, done:x.value.done, r:pack(x.value.result(), pool)}) }
  }
};
