// 引擎規則檢查：node tools/test.cjs（update.sh 最後也會跑，失敗就不會提交資料）
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8') + ';globalThis.SIM=SIM;');
const DATA = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', n + '.json'), 'utf8'));
let fail = 0;
const near = (name, got, want) => { const ok = Math.abs(got - want) <= Math.max(1e-6, Math.abs(want) * 1e-9); if(!ok){ fail++; console.log('✗', name, '得到', got, '應為', want) } else console.log('✓', name) };
const unit = (o = {}) => ({cid:'X', el:'None', dt:'Physical', sp:0, cd:1, _atk:1000, _hp:80000, _cr:0, _cdmg:50, _admg:0, _burstMax:0, bursts:[], _valsB:[{}], ef:[], ...o});
const cfg = (o = {}) => ({turns:1, sp:30, spRec:5, maxSp:30, def:0, advP:50, res:50, enemy:'None', ...o});
const hit = (v = 100, o = {}) => ({when:'onHit', k:'dmg', mode:'single', dt:'normal', hits:1, v, ...o});
const buff = (o = {}) => ({when:'beforeHit', k:'mod', mode:'single', b:'ATK%', role:'deal', tgt:'team', side:'ally', v:100, dur:2, atk:'ATK', ...o});
const run = (team, c, p) => SIM.simulate(team, cfg(c), false, p);
near('基本傷害', run([unit({ef:[hit()]})]), 1000);
near('連鎖每層 10%', run([unit({ef:[hit(100, {hits:3})]})]), 1000 * (1 + 1.1 + 1.2));
near('冷卻 3 → 第 5 回合再出手', run([unit({cd:3, ef:[hit()]})], {turns:3}), 2000);
near('冷卻 5 → 第 7 回合再出手', run([unit({cd:5, ef:[hit()]})], {turns:4}), 2000);
near('2 回合增益撐不到下次出手', run([unit({cid:'B', cd:99, ef:[buff()]}), unit({ef:[hit()]})], {turns:2}), 3000);
near('4 回合增益撐到下次出手', run([unit({cid:'B', cd:99, ef:[buff({dur:4})]}), unit({ef:[hit()]})], {turns:2}), 4000);
near('屬性優勢 ×1.5', run([unit({el:'Fire', ef:[hit()]})], {enemy:'Wind'}), 1500);
near('屬性劣勢吃抗性', run([unit({el:'Fire', ef:[hit()]})], {enemy:'Water'}), 500);
near('同屬性不受抗性影響', run([unit({el:'Light', ef:[hit()]})], {enemy:'Water'}), 1000);
near('致命率溢出 1:6', run([unit({_cr:110, ef:[hit()]})]), 1000 * (1 + (50 + 60) / 100));
const vulnFx = {when:'beforeHit', k:'mod', mode:'single', b:'DMG', role:'take', tgt:'enemy', side:'enemy', v:100, dur:2, vt:'all'};
near('固定傷害不吃易傷、不暴擊、不吃防禦', run([unit({_cr:100, ef:[vulnFx, hit(100, {dt:'fixed'})]})], {def:50}), 1000);
near('純粹傷害吃易傷、會暴擊', run([unit({_cr:100, ef:[vulnFx, hit(100, {dt:'pure'})]})], {def:50}), 3000);
const dot = o => ({when:'turnEndBeforeNextTurn', k:'dmg', mode:'single', dt:'normal', hits:1, v:10, dot:{type:'burn', dur:4}, ...o});
near('持續傷害每個遊戲回合結算（1、2、3）', run([unit({cd:99, ef:[dot()]})], {turns:2}), 300);
near('疊加型持續傷害依命中段數疊層', run([unit({cd:99, ef:[hit(0, {hits:5}), dot({mode:'stack', max:3})]})]), 300 * 1.5);
near('首擊後的易傷只影響之後的段數', run([unit({ef:[{...vulnFx, when:'afterFirstHit'}, hit(100, {hits:2})]})]), 1000 + 1100 * 2);
near('連鎖 7 以下用高倍率', run([unit({ef:[hit(0, {mode:'chainBased', main:200, sub:100, cond:{t:'chainUnder', threshold:7}})]})]), 2000);
near('SP 不夠就不出手', run([unit({sp:9, ef:[hit()]})], {sp:5}), 0);
near('SP 消耗減少', run([unit({cid:'B', cd:99, ef:[{when:'afterAction', k:'sp', op:'minus', scope:'skillCost', tgt:'team', side:'ally', v:2, dur:2}]}), unit({sp:7, ef:[hit()]})], {sp:5}), 1000);
near('競技場每回合都出手、連鎖不重置', run([unit({ef:[hit()]})], {turns:2, pvp:true, noCd:true}), 2100);
near('第 11 回合起死亡時間一層', run([unit({cd:10, ef:[hit()]})], {turns:6}), 1000 + 1000 * 2 * 1.5);
// 換服裝出手：兩套冷卻 9 的服裝輪流用；同角色的增益換服裝後仍在；不換時結果和行動表寫同一套一樣
{ const a = unit({cid:'A', cd:9, ef:[hit()]}), b = unit({cid:'B', cd:9, ef:[hit(200)]}), d = unit({cid:'D', cd:9, ef:[buff({tgt:'self', dur:4})]});
  const sc = rows => SIM.simulate([a], cfg({turns:rows.length}), false, 0, rows.map(c => c ? [[0, c]] : []));
  near('換服裝各自算冷卻', sc([a, b]), 3000);
  near('同一套還在冷卻就不能用', sc([a, a]), 1000);
  near('自身增益換服裝後仍有效', sc([d, a]), 2000);
  const h = unit({cid:'H', cd:9, ef:[{when:'afterAction', k:'cd', op:'minus', tgt:'next', v:7}]});
  near('縮短下一位所有服裝的冷卻', SIM.simulate([a, h], cfg({turns:3}), false, 0, [[[0, a]], [[1, h], [0, b]], [[0, a]]]), 4000);
  near('行動表與整場一套相同', SIM.simulate([d, a], cfg({turns:3}), false, 1, [1, 2, 3].map(() => [[0, d], [1, a]])), SIM.simulate([d, a], cfg({turns:3}), false, 1)); }
// 每套服裝單獨跑 6 次出手，不能出現 NaN 或負值
const gcfg = cfg({turns:6, enemy:'Fire', cond:true});
for(const c of DATA('costumes')) for(let bl = 0; bl <= (c.bursts || []).length; bl++){
  let v = {...c.lvv[5]}; const vals = [v]; for(let k = 0; k < bl; k++){ v = {...v}; for(const [kk, x] of c.bursts[k].add) v[kk] = (v[kk] || 0) + x; vals.push(v) }
  const u = {...c, sp:c.spLv[5], cd:c.cdLv[5], lv:5, _atk:10000, _hp:50000, _cr:50, _cdmg:100, _admg:20, _burstMax:bl, _valsB:vals, _plusPot:true};
  const d = SIM.simulate([u], gcfg, true);
  if(!(d.total >= 0) || !isFinite(d.total)){ fail++; console.log('✗', c.id, '爆發', bl, d.total) }
  for(const e of c.ef) for(const k of ['v', 'main', 'sub', 'base', 'per', 'fv', 'tv', 'dur', 'hits', 'stack']) if(typeof e[k] === 'string' && vals[bl][e[k]] == null && !(e.cond?.t === 'plusIsOpend')){ fail++; console.log('✗', c.id, '缺數值', e.k, k, e[k]) }
}
console.log(fail ? `${fail} 項不符` : '全部通過');
process.exit(fail ? 1 : 0);
