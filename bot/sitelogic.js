// Загружает логику сайта (index.html) в Node: те же функции расчётов, расписания и записи в базу,
// что работают на сайте. Выполняются только объявления функций и констант — без интерфейса.
const fs=require('fs'),vm=require('vm'),acorn=require('acorn');
function stubDom(){
  const h={get:(t,k)=>k===Symbol.toPrimitive?()=>'' :k==='length'?0:P,apply:()=>P,construct:()=>P,set:()=>true,has:()=>true};
  const P=new Proxy(function(){},h);return P;
}
function load(htmlPath,extra){
  const html=fs.readFileSync(htmlPath,'utf8');
  const scripts=[...html.matchAll(/<script(?: id="logic")?>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  const dom=stubDom();
  const store={};const ls={getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}};
  const ctx={console,setTimeout,clearTimeout,setInterval,clearInterval,Date,Math,JSON,Promise,Intl,URL,
    document:dom,window:null,localStorage:ls,sessionStorage:ls,navigator:{userAgent:'node'},location:{hash:'',href:'',origin:''},
    matchMedia:()=>({matches:false,addEventListener(){}}),getComputedStyle:()=>({getPropertyValue:()=>''}),
    requestAnimationFrame:f=>setTimeout(f,16),addEventListener(){},innerWidth:1200,innerHeight:800,devicePixelRatio:1,
    performance:{now:()=>Date.now()},fetch:globalThis.fetch,...(extra||{})};
  ctx.window=ctx;vm.createContext(ctx);
  let ok=0,skip=0;
  for(const src of scripts){
    let ast;try{ast=acorn.parse(src,{ecmaVersion:'latest',sourceType:'script'})}catch(e){continue}
    for(const node of ast.body){
      if(node.type!=='FunctionDeclaration'&&node.type!=='VariableDeclaration')continue;
      let code=src.slice(node.start,node.end);
      if(node.type==='VariableDeclaration'&&node.kind!=='var')code=code.replace(/^(const|let)\b/,'var');
      try{vm.runInContext(code,ctx,{filename:'index.html'});ok++}catch(e){skip++}
    }
  }
  return {ctx,ok,skip};
}
module.exports={load};
