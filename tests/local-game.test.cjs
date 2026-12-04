const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
const probe = 'globalThis.probe={getRole:()=>role, renderCases, getConfig:()=>config, getGame:()=>game, openCase, hostGrant, save};';
const instrumented = script.replace('establishRole();', probe + 'establishRole();');
assert.notEqual(instrumented, script);

function node(tag='div') {
  const flags=new Set(), handlers={}, attrs={};
  return {
    tag, handlers, attrs, children:[], dataset:{}, textContent:'', value:'', width:900, disabled:false,
    classList:{add:x=>flags.add(x), remove:x=>flags.delete(x), contains:x=>flags.has(x),
      toggle(x,flag){ if (flag??!flags.has(x)) flags.add(x); else flags.delete(x); }},
    style:{removeProperty(){},setProperty(){}}, getContext(){return new Proxy({}, {get:()=>()=>{}});},
    addEventListener(type,fn){handlers[type]=fn;}, append(...els){this.children.push(...els);},
    querySelector(){return node();}, click(){this.handlers.click?.();}, remove(){},
    setAttribute(k,v){attrs[k]=v;}, get offsetWidth(){return 0;},
    get parentElement(){return node();}
  };
}

function fixture(initial) {
  const clients=[], data=new Map();
  const keyMatch=script.match(/const STORE_PREFIX\s*=\s*['"]([^'"]+)/);
  assert.ok(keyMatch, 'the browser storage key can be read');
  const key=keyMatch[1];
  if(initial) data.set(key,JSON.stringify(initial));
  let lockHeld=false;
  const locks={request(name,options,callback){
    assert.equal(name,key); assert.equal(options.mode,'exclusive'); assert.equal(options.ifAvailable,true);
    if(lockHeld)return callback(null);
    lockHeld=true;
    return callback({name});
  }};
  function page(search='') {
    const nodes={}, events={}, downloads=[];
    let writes=0;
    const $=id=>nodes[id]??(nodes[id]=node());
    const localStorage={
      getItem:k=>data.get(k)??null,
      setItem(k,v){writes++;data.set(k,v);for(const c of clients)if(c.events!==events)c.events.storage?.({key:k,newValue:v,storageArea:c.localStorage});}
    };
    const ctx={
      navigator:{locks}, location:{href:'https://game.example/'+search,hash:'',search}, URLSearchParams,
      URL: class extends URL{static createObjectURL(blob){downloads.push(blob);return 'blob:stub';}},
      Blob:class {constructor(parts){this.parts=parts;}},
      document:{
        getElementById:$, querySelectorAll:()=>[], querySelector:()=>null, body:node(),
        addEventListener(type,fn){events[type]=fn;}, createElement:node
      },
      localStorage, addEventListener:(type,fn)=>{events[type]=fn;}, window:{scrollTo(){}},
      innerWidth:1000, innerHeight:800, setTimeout:()=>0, clearTimeout(){},
      requestAnimationFrame:()=>0, console, Math, Date
    };
    clients.push({events,localStorage});
    vm.runInNewContext(instrumented,ctx);
    return {nodes, $, current:ctx.probe, downloads, get writes(){return writes;}};
  }
  return {page,data,key};
}

const initial={
  config:{name:'Test',prizes:['Old'],grandPrize:'',emptyCases:0,trivia:[],wheel:[{label:'+1 CASE',type:'picks',value:1,color:'#000000'}]},
  game:{spins:0,picks:0,qAnswered:0,usedTrivia:[],log:[],cases:[{opened:false,content:null,grand:false}],pool:['Old'],sig:JSON.stringify([['Old'],0,''])}
};

test('export downloads the current draft without persisting it or changing the board',()=>{
  const f=fixture(initial), host=f.page();
  for(const [id,value] of Object.entries({cfgName:'Test',cfgPrizes:'New\nSecond',cfgEmpty:'0',cfgGrand:'',cfgQPer:'1'}))host.$(id).value=value;
  host.nodes.exportBtn.click();
  assert.deepEqual(JSON.parse(host.downloads[0].parts[0]).prizes,['New','Second']);
  assert.deepEqual(JSON.parse(f.data.get(f.key)).game.pool,['Old']);
  assert.equal(host.current.getConfig().prizes[0],'Old');
  assert.equal(host.writes,0);
});

test('one host writes and both an explicit display and a second host tab only follow',()=>{
  const f=fixture(initial), host=f.page(), other=f.page(), display=f.page('?view=1');
  assert.equal(host.current.getRole(),'host');
  assert.equal(other.current.getRole(),'display');
  assert.equal(display.current.getRole(),'display');
  other.current.hostGrant('spins');display.current.hostGrant('spins');
  assert.equal(other.writes,0);assert.equal(display.writes,0);
  host.current.hostGrant('spins');host.current.hostGrant('spins');
  assert.equal(host.current.getGame().spins,2);
  assert.equal(other.current.getGame().spins,2);
  assert.equal(display.current.getGame().spins,2);
  assert.equal(JSON.parse(f.data.get(f.key)).game.spins,2);
});

test('unopened cases are native labeled buttons, disabled in display mode',()=>{
  const f=fixture(initial), host=f.page(), display=f.page('?view=1');
  host.current.renderCases();display.current.renderCases();
  const editable=host.nodes.caseGrid.children[0], readonly=display.nodes.caseGrid.children[0];
  assert.equal(editable.tag,'button');
  assert.equal(editable.type,'button');
  assert.equal(editable.attrs['aria-label'],'Open briefcase 1');
  assert.equal(editable.disabled,false);
  assert.equal(readonly.disabled,true);
});

test('public relay is not used by the page',()=>{
  assert.doesNotMatch(script,/ntfy\.sh|EventSource|\bfetch\s*\(/);
});
