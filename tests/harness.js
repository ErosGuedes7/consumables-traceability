// Loads ../index.html into jsdom with a fake in-memory claude.use('db'|'assets'|'downloads').
const {JSDOM}=require('jsdom');const fs=require('fs');const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const tick=(ms=0)=>new Promise(r=>setTimeout(r,ms));

function makeDb(opts={}){
  const cols=new Map(); // name -> Map(id->data)
  const subs=[];const log=[];
  const col=n=>{if(!cols.has(n))cols.set(n,new Map());return cols.get(n)};
  const clone=o=>JSON.parse(JSON.stringify(o));
  const checkUndef=(o,p='')=>{for(const k in o){const v=o[k];if(v===undefined)throw new Error('undefined field '+p+k);if(v&&typeof v==='object')checkUndef(v,p+k+'.')}};
  const fire=name=>{for(const s of subs)if(s.name===name)setTimeout(()=>s.cb(snap(s)),opts.snapDelay||0)};
  const snap=s=>{let docs=[...col(s.name).entries()].map(([id,d])=>({id,data:()=>clone(d)}));
    if(s.order){docs.sort((a,b)=>{const x=a.data()[s.order.f],y=b.data()[s.order.f];return s.order.d==='desc'?(x<y?1:x>y?-1:0):(x<y?-1:x>y?1:0)})}
    if(s.lim)docs=docs.slice(0,s.lim);return {docs}};
  const parse=p=>{const i=p.indexOf('/');const rest=p.slice(i+1);if(!rest||/\//.test(rest)||rest==='.'||rest==='..')throw new Error('invalid doc path '+p);return [p.slice(0,i),rest]};
  const db={
    _cols:cols,log,failNext:null,
    doc(path){const [n,id]=parse(path);return{
      async set(d){await tick(opts.latency||0);if(db.failNext&&db.failNext(n,'set',id))throw new Error('injected set failure');checkUndef(d);col(n).set(id,clone(d));log.push(['set',path]);fire(n)},
      async update(p){await tick(opts.latency||0);if(db.failNext&&db.failNext(n,'update',id))throw new Error('injected update failure');checkUndef(p);if(!col(n).has(id))throw new Error('not found '+path);col(n).set(id,{...col(n).get(id),...clone(p)});log.push(['update',path]);fire(n)},
      async delete(){await tick(opts.latency||0);if(db.failNext&&db.failNext(n,'delete',id))throw new Error('injected delete failure');col(n).delete(id);log.push(['delete',path]);fire(n)},
      async get(){return col(n).has(id)?{exists:true,data:()=>clone(col(n).get(id))}:{exists:false}}}},
    collection(name){const s={name,cb:null,order:null,lim:null};const api={orderBy(f,d){s.order={f,d};return api},limit(n){s.lim=n;return api},
      onSnapshot(cb){s.cb=cb;subs.push(s);setTimeout(()=>cb(snap(s)),0);return()=>{}}};return api}
  };
  return db;
}

async function load(opts={}){
  const db=makeDb(opts);const saved=[];const uploads=[];
  const claude={use:async k=>{if(k==='db')return db;if(k==='assets')return{upload:async f=>{uploads.push(f.name);return{id:'asset'+uploads.length}}};
    if(k==='downloads')return{save:async o=>{saved.push(o)}};throw new Error('no cap '+k)}};
  const errors=[];
  const dom=new JSDOM(html,{runScripts:'dangerously',url:'http://localhost/',pretendToBeVisual:true,beforeParse(w){
    w.claude=claude;w.addEventListener('error',e=>errors.push(e.error||e.message));
    w.HTMLElement.prototype.scrollIntoView=function(){};w.alert=m=>errors.push('alert:'+m)}});
  const w=dom.window;const d=w.document;
  await tick(30);
  const $=id=>d.getElementById(id);
  const A={dom,w,d,db,saved,uploads,errors,$,tick,
    msg:()=>({cls:$('msg').className,text:$('msg').textContent}),
    setJob(e,wo,op='tester'){$('engine').value=e;$('wo').value=wo;$('op').value=op},
    async scan(code){const el=$('scan');el.value=code;el.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await tick(20)},
    mode(m){$(m==='ret'?'m-ret':'m-issue').click()},
    click(el){el.dispatchEvent(new w.MouseEvent('click',{bubbles:true}))},
    btn(text,root=d){return [...root.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(text))},
    async createPO(number,lines,supplier='ACME'){A.setTab('po');$('newpo').click();const m=$('modal');
      m.querySelectorAll('input[type=text]')[0].value=number;m.querySelectorAll('input[type=text]')[1].value=supplier;
      const addBtn=A.btn('+ Add line',m);
      lines.forEach((l,i)=>{if(i>0)addBtn.click();const row=m.querySelectorAll('.linerow')[i];
        row.querySelector('[data-f=partNo]').value=l.partNo;row.querySelector('[data-f=desc]').value=l.desc||'';row.querySelector('[data-f=qty]').value=l.qty;row.querySelector('[data-f=uom]').value=l.uom||'EA'});
      A.btn('Create PO',m).click();await tick(30+3*(opts.snapDelay||0));return [...db._cols.get('pos').values()].find(p=>p.number===number)},
    setTab(t){d.querySelector(`nav button[data-t=${t}]`).click()},
    async receive(poNumber,li,{qty,count=1,lot='LOT1',exp,noexp=false}){A.setTab('po');
      const card=[...d.querySelectorAll('.po')].find(c=>c.querySelector('h3').textContent===poNumber);
      const rb=[...card.querySelectorAll('button')].filter(b=>b.textContent==='Receive')[li];rb.click();
      const m=$('modal');const ins=m.querySelectorAll('input');
      // order: qty,count,lot,mfg,life,exp,noexp,...
      ins[0].value=String(qty);ins[1].value=String(count);ins[2].value=lot;
      if(noexp){ins[6].checked=true;ins[6].dispatchEvent(new w.Event('change'))}else ins[5].value=exp;
      A.btn('Receive into stock',m).click();await tick(60+count*5+3*(opts.snapDelay||0));
      return m},
    units:()=>[...db._cols.get('units')?.values()||[]],
    unit:id=>db._cols.get('units').get(id),
    txs:()=>[...db._cols.get('tx')?.values()||[]].sort((a,b)=>a.ts<b.ts?-1:1),
    pos:()=>[...db._cols.get('pos')?.values()||[]],
  };
  return A;
}
module.exports={load,tick,makeDb};
