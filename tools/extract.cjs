// 只解析 JS 原始碼的語法樹，把常數物件/陣列字面值轉成 JSON；不執行任何程式碼
const acorn = require('acorn'); const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');
const ast = acorn.parse(src, {ecmaVersion: 'latest', sourceType: 'module'});
const vars = {};
function lit(n){
  if(!n) return null;
  switch(n.type){
    case 'Literal': return n.value;
    case 'TemplateLiteral': return n.quasis.map(q=>q.value.cooked).join('');
    case 'ArrayExpression': return n.elements.map(lit);
    case 'ObjectExpression': { const o={}; for(const p of n.properties){ if(p.type!=='Property') continue; const k=p.key.type==='Identifier'?p.key.name:p.key.value; o[k]=lit(p.value);} return o; }
    case 'UnaryExpression': { const v=lit(n.argument); return n.operator==='-'?-v:n.operator==='!'?!v:null; }
    case 'Identifier': return {$ref:n.name};
    default: return {$expr:n.type};
  }
}
for(const st of ast.body){
  if(st.type==='VariableDeclaration') for(const d of st.declarations){ if(d.id.type==='Identifier' && d.init) vars[d.id.name]=lit(d.init) }
}
// 展開互相引用的變數（最多 3 層）
function res(v,depth){ if(depth>4) return v; if(Array.isArray(v)) return v.map(x=>res(x,depth)); if(v&&typeof v==='object'){ if('$ref' in v && v.$ref in vars) return res(vars[v.$ref],depth+1); const o={}; for(const k in v) o[k]=res(v[k],depth); return o;} return v }
const out={}; for(const k in vars) out[k]=res(vars[k],0);
fs.writeFileSync(process.argv[3], JSON.stringify(out));
console.log(Object.keys(out).length, 'vars');
