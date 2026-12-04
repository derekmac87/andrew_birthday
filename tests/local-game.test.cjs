const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
const probe = 'globalThis.probe={getRole:()=>role, renderCases, show, getConfig:()=>config, getGame:()=>game, openCase, hostGrant, save};';
const instrumented = script.replace('establishRole();', probe + 'establishRole();');
assert.notEqual(instrumented, script);

function node(tag='div') {
  const flags=new Set(), handlers={}, attrs={}, parentStub={classList:{toggle(){}}};
  function matches(n,selector){
    if(selector.startsWith('.'))return n.classList.contains(selector.slice(1));
    if(selector.startsWith('[data-f=')){
      const [,field,checked]=selector.match(/^\[data-f=([^\]]+)\](:checked)?$/);
      return n.dataset.f===field&&(!checked||n.checked);
    }
    return n.tag===selector;
  }
  return {
    tag, handlers, attrs, children:[], dataset:{}, textContent:'', value:'', width:900, clientWidth:900, disabled:false,
    get className(){return [...flags].join(' ');},
    set className(v){flags.clear(); String(v).split(/\s+/).filter(Boolean).forEach(f=>flags.add(f));},
    set innerHTML(v){this.children=[]; if(v==='') this.textContent='';},
    classList:{add:(...xs)=>xs.forEach(x=>flags.add(x)), remove:(...xs)=>xs.forEach(x=>flags.delete(x)), contains:x=>flags.has(x),
      toggle(x,flag){ if (flag??!flags.has(x)) flags.add(x); else flags.delete(x); }},
    style:{removeProperty(){},setProperty(){}}, getContext(){return new Proxy({}, {get:()=>()=>{}});},
    addEventListener(type,fn){handlers[type]=fn;},
    append(...els){els.forEach(e=>{e.parent=this; this.children.push(e);});},
    querySelectorAll(selector){return this.children.flatMap(n=>[...(matches(n,selector)?[n]:[]),...n.querySelectorAll(selector)]);},
    querySelector(selector){return this.querySelectorAll(selector)[0]??(selector==='.headline'?node():null);},
    click(){if(!this.disabled)this.handlers.click?.();},
    remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);},
    focus(){},
    setAttribute(k,v){attrs[k]=v;}, removeAttribute(k){delete attrs[k];delete this[k];},
    getBoundingClientRect(){return {top:0};}, get offsetWidth(){return 0;},
    get parentElement(){return this.parent??parentStub;}
  };
}

function fixture(initial) {
  const clients=[], data=new Map(), timers=new Map();
  let now=1000000, nextTimer=0;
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
    const screens=['challenge','wheel','cases','setup'].map(name=>{
      const id='screen-'+name, screen=$(id); screen.id=id;
      screen.classList.add('screen'); if(name==='challenge')screen.classList.add('active'); return screen;
    });
    class Clock extends Date {constructor(){super(now);} static now(){return now;}}
    const localStorage={
      getItem:k=>data.get(k)??null,
      setItem(k,v){writes++;data.set(k,v);for(const c of clients)if(c.events!==events)c.events.storage?.({key:k,newValue:v,storageArea:c.localStorage});}
    };
    const ctx={
      navigator:{locks}, location:{href:'https://game.example/'+search,hash:'',search}, URLSearchParams,
      URL: class extends URL{static createObjectURL(blob){downloads.push(blob);return 'blob:stub';}},
      Blob:class {constructor(parts){this.parts=parts;}},
      document:{
        getElementById:$,
        querySelectorAll(selector){
          if(selector==='.screen')return screens;
          const m=selector.match(/^#(\w+) (.+)$/);
          return m?$(m[1]).querySelectorAll(m[2]):[];
        },
        querySelector:selector=>selector==='.screen.active'?screens.find(n=>n.classList.contains('active')):node(),
        body:node(),
        addEventListener(type,fn){events[type]=fn;}, createElement:node
      },
      localStorage, addEventListener:(type,fn)=>{events[type]=fn;}, window:{scrollTo(){},scrollY:0},
      getComputedStyle:()=>({}), innerWidth:1000, innerHeight:800, confirm:()=>true,
      setTimeout(fn,delay){const id=++nextTimer;timers.set(id,{fn,at:now+delay});return id;},
      clearTimeout(id){timers.delete(id);},
      requestAnimationFrame:()=>0, console, Math, Date:Clock
    };
    clients.push({events,localStorage});
    vm.runInNewContext(instrumented,ctx);
    return {nodes, $, current:ctx.probe, downloads, get writes(){return writes;}};
  }
  function tick(ms){
    const end=now+ms;
    while(true){
      const item=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!item)break;
      const [id,t]=item; timers.delete(id); now=t.at; t.fn();
    }
    now=end;
  }
  return {page,data,key,tick};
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

test('setup row edits stay draft, including unfinished questions and gameplay saves',()=>{
  const f=fixture(initial), host=f.page(), display=f.page('?view=1');
  host.current.show('setup');
  host.$('cfgPrizes').value='New\nSecond';
  host.$('addQ').click();
  const unfinished=host.$('cfgTrivia').children[0];
  unfinished.querySelector('[data-f=q]').value='Unfinished';
  host.$('addQ').click();
  assert.equal(host.$('cfgTrivia').children.length,2);
  assert.equal(host.$('cfgTrivia').children[0],unfinished);
  host.$('cfgTrivia').children[1].querySelector('button').click();
  host.$('addSeg').click();
  host.$('cfgWheel').children[0].querySelector('button').click();
  host.$('grantSpin').click();
  host.current.show('wheel');
  host.current.show('setup');
  assert.equal(host.$('cfgPrizes').value,'New\nSecond');
  assert.equal(host.$('cfgTrivia').children[0].querySelector('[data-f=q]').value,'Unfinished');
  assert.equal(host.$('cfgWheel').children.length,1);
  const persisted=JSON.parse(f.data.get(f.key));
  assert.deepEqual(persisted.config.prizes,['Old']);
  assert.deepEqual(persisted.config.trivia,[]);
  assert.deepEqual(persisted.config.wheel,initial.config.wheel);
  assert.deepEqual(persisted.game.pool,['Old']);
  assert.equal(display.current.getGame().cases.length,1);
  host.$('saveCfg').click();
  const saved=JSON.parse(f.data.get(f.key));
  assert.deepEqual(saved.config.prizes,['New','Second']);
  assert.deepEqual(saved.game.pool.sort(),['New','Second']);
  assert.equal(saved.game.cases.length,2);
  assert.equal(display.current.getGame().cases.length,2);
});

test('trivia mirrors the pending question, then the answer and verdict, without display writes',()=>{
  const quiz={...initial,config:{...initial.config,questionsPerGame:1,trivia:[
    {q:'Select the second option',options:['First','Second'],answer:1}
  ]}};
  const f=fixture(quiz), host=f.page(), display=f.page('?view=1');
  display.current.show('wheel');
  host.$('btnTrivia').click();
  const late=f.page('?view=1');
  for(const d of [display,late]){
    assert.ok(d.$('screen-challenge').classList.contains('active'));
    assert.equal(d.$('tQuestion').textContent,'Select the second option');
    assert.equal(d.$('tOptions').children[1].children[1].textContent,'Second');
    assert.equal(d.$('tOptions').children[1].disabled,true);
    assert.equal(d.$('tOptions').children[1].classList.contains('correct'),false);
    d.$('tOptions').children[1].click();
    assert.equal(d.writes,0);
  }
  assert.equal(JSON.parse(f.data.get(f.key)).game.liveTrivia.answer,undefined);
  host.$('tReveal').click();
  assert.equal(display.$('tOptions').children[1].classList.contains('correct'),true);
  host.$('tMarkRight').click();
  assert.match(display.$('tVerdict').textContent,/WINNER/);
  assert.equal(display.current.getGame().spins,1);
  host.$('tNext').click();
  assert.equal(display.$('chTrivia').classList.contains('hidden'),true);
  assert.equal(display.current.getGame().liveTrivia,null);
});

test('case reveal hides the prize during the drumroll and follows host dismissal, including late viewers',()=>{
  const ready={...initial,game:{...initial.game,picks:1}};
  const f=fixture(ready), host=f.page(), display=f.page('?view=1');
  host.current.openCase(0);
  const late=f.page('?view=1');
  for(const d of [host,display,late]){
    assert.equal(d.$('caseOverlay').classList.contains('show'),true);
    assert.equal(d.$('ovText').textContent,'');
    assert.equal(d.$('caseGrid').children[0].tag,'button');
  }
  f.tick(2800);
  assert.match(display.$('ovText').textContent,/Old/);
  const afterAnimation=f.page('?view=1');
  assert.match(afterAnimation.$('ovText').textContent,/Old/);
  assert.equal(display.$('ovClose').classList.contains('hidden'),true);
  display.$('ovClose').click();
  assert.equal(display.$('caseOverlay').classList.contains('show'),true);
  host.$('ovClose').click();
  for(const d of [host,display,late,afterAnimation]){
    assert.equal(d.$('caseOverlay').classList.contains('show'),false);
    assert.equal(d.$('ovText').textContent,'');
    assert.equal(d.$('caseGrid').children[0].tag,'div');
  }
  assert.equal(display.writes,0);
});

test('reset cancels a pending case animation on both host and display',()=>{
  const f=fixture({...initial,game:{...initial.game,picks:1}}), host=f.page(), display=f.page('?view=1');
  host.current.openCase(0);
  host.current.show('setup');
  host.$('resetGame').click();
  f.tick(3000);
  assert.equal(host.$('caseOverlay').classList.contains('show'),false);
  assert.equal(display.$('caseOverlay').classList.contains('show'),false);
  assert.equal(display.$('ovText').textContent,'');
  assert.equal(display.$('caseGrid').children[0].tag,'button');
});
