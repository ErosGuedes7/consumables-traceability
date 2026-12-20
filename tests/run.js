const assert=require('assert');const {load,tick}=require('./harness');
const tests=[];const T=(n,f)=>tests.push([n,f]);
const future=()=>{const d=new Date();d.setFullYear(d.getFullYear()+2);return d.toISOString().slice(0,10)};
const past=()=>{const d=new Date();d.setDate(d.getDate()-5);return d.toISOString().slice(0,10)};
async function setup(opts,{qty=10,count=2,exp=future(),line=10}={}){
  const A=await load(opts);
  await A.createPO('PO-1',[{partNo:'P-100',desc:'Sealant',qty:line,uom:'ML'}]);
  await A.receive('PO-1',0,{qty,count,exp});
  A.setTab('issue');A.setJob('ESN1','WO-1');
  await A.tick(150);const ids=A.units().map(u=>u.barcode).sort();return {A,ids};
}
const msgOk=A=>assert.ok(/ok|warn/.test(A.msg().cls),'expected ok msg, got '+JSON.stringify(A.msg()));
const msgBad=(A,re)=>{assert.strictEqual(A.msg().cls,'bad',JSON.stringify(A.msg()));if(re)assert.match(A.msg().text,re)};

T('PO create + receive 2 containers + status',async()=>{
  const {A,ids}=await setup({}, {qty:5,count:2,line:15});
  assert.strictEqual(ids.length,2);assert.strictEqual(A.pos()[0].lines[0].received,10);
  assert.strictEqual(A.txs().filter(t=>t.type==='receive').length,2);
  assert.match(A.d.querySelector('.po .tag').textContent,/Partial/);
  await A.receive('PO-1',0,{qty:5,count:1,exp:future()});
  assert.match(A.d.querySelector('.po .tag').textContent,/Received/);
  assert.strictEqual(A.errors.length,0,String(A.errors));
});
T('PO status Open then Closed',async()=>{
  const A=await load();await A.createPO('PO-2',[{partNo:'X',qty:1}]);
  assert.match(A.d.querySelector('.po .tag').textContent,/Open/);
  A.click(A.btn('Close PO'));await tick(30);
  assert.ok(A.pos()[0].closed);assert.ok(A.d.querySelector('#polist').textContent.includes('No matching')||!A.d.querySelector('.po'));
});
T('partial issue then over-issue',async()=>{
  const {A,ids}=await setup();
  await A.scan(ids[0]);// panel
  A.$('curq').value='3.5';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  msgOk(A);assert.strictEqual(A.unit(ids[0]).qty,6.5);
  await A.scan(ids[0].toLowerCase());A.$('curq').value='7';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  msgBad(A,/Only 6.5/);assert.strictEqual(A.unit(ids[0]).qty,6.5);
  assert.strictEqual(A.txs().filter(t=>t.type==='issue').length,1);
});
T('issue floating point rounding',async()=>{
  const {A,ids}=await setup({}, {qty:1});
  for(const q of ['0.1','0.2','0.3'])await(async()=>{await A.scan(ids[0]);A.$('curq').value=q;A.click(A.btn('Issue',A.$('cur')));await tick(40)})();
  assert.strictEqual(A.unit(ids[0]).qty,0.4);
  await A.scan(ids[0]);A.$('curq').value='0.4';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  assert.strictEqual(A.unit(ids[0]).qty,0);
  await A.scan(ids[0]);msgBad(A,/no stock left/);
});
T('expired blocked',async()=>{
  const {A,ids}=await setup({}, {exp:past(),count:1});
  await A.scan(ids[0]);msgBad(A,/EXPIRED/);assert.strictEqual(A.unit(ids[0]).qty,10);
  A.$('quick').checked=true;await A.scan(ids[0]);msgBad(A,/EXPIRED/);
});
T('unknown barcode / missing engine',async()=>{
  const {A,ids}=await setup();
  await A.scan('NOPE/../x');msgBad(A,/Unknown/);
  A.setJob('','');await A.scan(ids[0]);msgBad(A,/Enter Engine/);
});
T('scanner noise: control chars / whitespace / lowercase',async()=>{
  const {A,ids}=await setup();
  await A.scan('  '+ids[0].toLowerCase()+'\r\n');assert.ok(A.$('cur').textContent.includes(ids[0]),'panel should show');
  await A.scan('\x1d'+ids[0]+'\t');assert.ok(A.$('cur').textContent.includes(ids[0]),'GS/tab noise should be stripped');
});
T('return to WO, too much, other WO',async()=>{
  const {A,ids}=await setup();A.$('quick').checked=false;
  await A.scan(ids[0]);A.$('curq').value='4';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  A.setJob('ESN2','WO-2');await A.scan(ids[0]);A.$('curq').value='2';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  A.mode('ret');await A.scan(ids[0]);
  const sel=A.$('curjob');assert.strictEqual(sel.options.length,2);
  sel.value=[...sel.options].findIndex(o=>o.text.startsWith('WO-1'));A.$('curq').value='5';A.click(A.btn('Return',A.$('cur')));await tick(40);msgBad(A,/Only 4/);
  A.$('curq').value='1.5';A.click(A.btn('Return',A.$('cur')));await tick(40);msgOk(A);
  assert.strictEqual(A.unit(ids[0]).qty,5.5);
  const bad=A.txs().filter(t=>t.type==='return')[0];assert.strictEqual(bad.wo,'WO-1');
});
T('undo issue, undo return, undo twice rapid',async()=>{
  const {A,ids}=await setup();
  await A.scan(ids[0]);A.$('curq').value='4';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  A.mode('ret');await A.scan(ids[0]);A.$('curq').value='1';A.click(A.btn('Return',A.$('cur')));await tick(40);
  assert.strictEqual(A.unit(ids[0]).qty,7);
  A.click(A.$('undo'));await tick(40);assert.strictEqual(A.unit(ids[0]).qty,6);// undo return
  A.click(A.$('undo'));A.click(A.$('undo'));await tick(60);// double click: must undo only once
  assert.strictEqual(A.unit(ids[0]).qty,10);assert.strictEqual(A.txs().filter(t=>t.type!=='receive').length,0);
  assert.ok(A.$('undo').disabled);
});
T('undo return impossible if stock consumed elsewhere is guarded',async()=>{
  const {A,ids}=await setup({}, {count:1,qty:2});
  await A.scan(ids[0]);A.$('curq').value='2';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  A.mode('ret');await A.scan(ids[0]);A.$('curq').value='2';A.click(A.btn('Return',A.$('cur')));await tick(40);
  A.mode('issue');await A.scan(ids[0]);A.$('curq').value='2';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  assert.strictEqual(A.unit(ids[0]).qty,0);
});
T('quick mode: repeated scans, rapid scans before snapshot',async()=>{
  const {A,ids}=await setup({snapDelay:50,latency:5}, {qty:3,count:1});
  A.$('quick').checked=true;
  for(let i=0;i<3;i++){A.$('scan').value=ids[0];A.$('scan').dispatchEvent(new A.w.KeyboardEvent('keydown',{key:'Enter'}))}
  await A.tick(300);
  assert.strictEqual(A.unit(ids[0]).qty,0);assert.strictEqual(A.txs().filter(t=>t.type==='issue').length,3);
  A.$('scan').value=ids[0];A.$('scan').dispatchEvent(new A.w.KeyboardEvent('keydown',{key:'Enter'}));await A.tick(200);
  msgBad(A,/no stock/);
});
T('quick mode rapid returns cannot over-return',async()=>{
  const {A,ids}=await setup({snapDelay:50,latency:5}, {qty:3,count:1});
  A.$('quick').checked=true;
  await A.scan(ids[0]);await A.tick(150);
  A.mode('ret');
  for(let i=0;i<3;i++){A.$('scan').value=ids[0];A.$('scan').dispatchEvent(new A.w.KeyboardEvent('keydown',{key:'Enter'}))}
  await A.tick(400);
  assert.strictEqual(A.unit(ids[0]).qty,3,'qty must equal received (only 1 out)');
  assert.strictEqual(A.txs().filter(t=>t.type==='return').length,1);
});
T('failed tx write does not leave qty changed',async()=>{
  const {A,ids}=await setup({}, {count:1});
  A.db.failNext=(n,op)=>n==='tx'&&op==='set';
  await A.scan(ids[0]);A.$('curq').value='3';A.click(A.btn('Issue',A.$('cur')));await tick(60);
  msgBad(A,/Could not save/);A.db.failNext=null;await tick(20);
  assert.strictEqual(A.unit(ids[0]).qty,10,'db qty must be rolled back');
  assert.strictEqual(A.txs().filter(t=>t.type==='issue').length,0);
});
T('failed undo delete keeps consistent',async()=>{
  const {A,ids}=await setup({}, {count:1});
  await A.scan(ids[0]);A.$('curq').value='3';A.click(A.btn('Issue',A.$('cur')));await tick(40);
  A.db.failNext=(n,op)=>n==='tx'&&op==='delete';
  A.click(A.$('undo'));await tick(60);A.db.failNext=null;await tick(20);
  assert.strictEqual(A.unit(ids[0]).qty,7,'issue stays in force if undo failed');
});
T('error messages never blank',async()=>{
  const {A,ids}=await setup({}, {count:1});
  A.db.failNext=()=>{throw {}};
  await A.scan(ids[0]);A.$('curq').value='1';A.click(A.btn('Issue',A.$('cur')));await tick(60);
  msgBad(A,/Could not save.+\S/);
});
T('escape / overlay does not close modal while saving',async()=>{
  const A=await load({latency:20});await A.createPO('P',[{partNo:'A',qty:2}]);
  A.setTab('po');A.click([...A.d.querySelectorAll('button')].find(b=>b.textContent==='Receive'));
  const ins=A.$('modal').querySelectorAll('input');ins[2].value='L';ins[5].value=future();
  A.btn('Receive into stock',A.$('modal')).click();await A.tick(5);
  A.d.dispatchEvent(new A.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.ok(A.$('ovl').classList.contains('on'),'modal closed while busy');
  await A.tick(300);assert.ok(A.$('modal').textContent.includes('Received 1 container'));
});
T('receive failure mid-way rolls back local state and orphans',async()=>{
  const A=await load();await A.createPO('P',[{partNo:'A',qty:4}]);
  let n=0;A.db.failNext=(c,op)=>c==='tx'&&op==='set'&&++n===2;
  await A.receive('P',0,{qty:2,count:2,exp:future()});
  A.db.failNext=null;await A.tick(30);
  assert.strictEqual(A.pos()[0].lines[0].received,0);
  assert.strictEqual(A.units().length,0,'orphan units left behind');
  assert.strictEqual(A.txs().length,0);
});
T('stale PO lines: receiving two lines in sequence keeps both',async()=>{
  const A=await load();await A.createPO('P',[{partNo:'A',qty:2},{partNo:'B',qty:2}]);
  await A.receive('P',0,{qty:2,exp:future()});A.click(A.btn('Done'));
  await A.receive('P',1,{qty:2,exp:future()});
  assert.deepStrictEqual(A.pos()[0].lines.map(l=>l.received),[2,2]);
});
T('odd characters in barcode id',async()=>{
  const {A,ids}=await setup({}, {count:1});
  // legacy/imported unit with odd barcode
  const u={...A.unit(ids[0]),barcode:'ab/c#1 ?%'};await A.db.doc('units/AB_C_1___').set(u);await A.tick(20);
  await A.scan('ab/c#1 ?%');assert.ok(A.$('cur').textContent.includes('ab/c#1'),A.msg().text);
  A.$('curq').value='1';A.click(A.btn('Issue',A.$('cur')));await tick(40);msgOk(A);
  assert.strictEqual(A.db._cols.get('units').get('AB_C_1___').qty,9);
  A.mode('ret');await A.scan('ab/c#1 ?%');assert.ok(A.$('cur').textContent.includes('Return')||A.$('curjob'),A.msg().text);
});
T('stock/trace/log render with depleted units, no errors',async()=>{
  const {A,ids}=await setup();A.$('quick').checked=true;
  await A.scan(ids[0]);A.setTab('stock');A.$('stdepl').checked=true;A.$('stdepl').dispatchEvent(new A.w.Event('input'));
  A.setTab('trace');A.$('trq').value='WO-1';A.$('trq').dispatchEvent(new A.w.Event('input'));
  assert.ok(A.$('trres').textContent.includes(ids[0]));
  assert.strictEqual(A.errors.length,0,String(A.errors));
});
(async()=>{let f=0;for(const [n,fn] of tests){try{await fn();console.log('ok   '+n)}catch(e){f++;console.log('FAIL '+n+'\n     '+String(e.message).split('\n')[0])}}
console.log(f?f+' failed':'all passed');process.exit(f?1:0)})();
