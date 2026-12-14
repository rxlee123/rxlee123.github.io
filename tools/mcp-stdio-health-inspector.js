'use strict';
const $ = id => document.getElementById(id);
function sample(n) {
  const protocolVersion = '2025-11-25';
  const tool = {name:'lookup',inputSchema:{type:'object',properties:{key:{type:'string'}}}};
  if(n===3) tool.inputSchema.properties.key.enum = Array.from({length:900},(_,i)=>`item-${i}`);
  const frame = (ms,channel,data) => `[${ms}ms] ${channel}: ${JSON.stringify({jsonrpc:'2.0',...data})}`;
  return [frame(0,'stdin',{id:1,method:'initialize',params:{protocolVersion,capabilities:{},clientInfo:{name:'probe',version:'1'}}}),
    `[12ms] ${n===1?'stdout':'stderr'}: Ready on stdio`,
    frame(85,'stdout',{id:1,result:{protocolVersion:n===2?'2024-11-05':protocolVersion,capabilities:n===2?{}:{tools:{}},serverInfo:{name:'catalog',version:'1'}}}),
    frame(90,'stdin',{method:'notifications/initialized'}),
    n===4 && frame(92,'stdout',{id:null,error:{code:-32601,message:'Unhandled notification'}}),
    frame(100,'stdin',{id:2,method:'tools/list'}),
    frame(n===3?4850:145,'stdout',{id:n===4?'2':2,result:{tools:[tool]}})].filter(Boolean).join('\n');
}
const object = v => !!v && typeof v==='object' && !Array.isArray(v);
function inspect(raw,timeout,limit) {
  const issues = new Set(), pending = new Map();
  let frames=0, contamination=0, stderr=0, last=-1, latency=null, bytes=0, initialized=false, notified=false, listed=false;
  const fail = message => issues.add(message);
  if(![timeout,limit].every(v=>Number.isSafeInteger(v)&&v>0)) fail('Enter positive whole-number budgets.');
  raw.split(/\r?\n/).forEach((line,i)=>{
    if(!line.trim()) return;
    const [,stamp,label,payload] = line.trim().match(/^(?:\[?(\d+)ms\]?\s+)?(?:\[?(stdin|stdout|stderr)\]?[:> ]+)?(.*)$/i);
    const channel=label?.toLowerCase();
    if(channel==='stderr'){stderr++;return;}
    const error = msg=>fail(`Line ${i+1}: ${msg}`);
    if(stamp!==undefined){
      if(+stamp<last || !Number.isSafeInteger(+stamp)) error('Use increasing elapsed milliseconds.');
      last=+stamp;
    }
    let m;
    try { m=JSON.parse(payload); } catch { m=null; }
    if(!object(m)||m.jsonrpc!=='2.0'){
      if(channel!=='stdin') contamination++;
      error('Emit one JSON-RPC 2.0 object per line; send banners to stderr.');return;
    }
    const request='method' in m, hasId='id' in m;
    if(hasId && !(typeof m.id==='string'||Number.isSafeInteger(m.id))){error('Use a string or integer ID; never reply to a notification.');return;}
    if(request){
      if(typeof m.method!=='string'||!m.method||'result' in m||'error' in m||('params' in m&&!object(m.params))){error('Fix the request envelope.');return;}
      if(m.method.startsWith('notifications/') && hasId) error('Remove the notification ID.');
      if(m.method==='notifications/initialized'){
        if(!initialized||channel==='stdout') error('Send initialized from the client after initialization.');
        notified=true;
      }
      if(['initialize','tools/list'].includes(m.method)&&(!hasId||channel==='stdout')) error('Send a client request with an ID.');
      if(m.method==='tools/list'&&(!initialized||!notified)) error('Complete the initialized notification before discovery.');
      if(hasId){
        if(pending.has(m.id)) error('Use unique outstanding request IDs.');
        pending.set(m.id,{...m,channel});
      }
    } else {
      if(!hasId||('result' in m)===('error' in m)||!object(m.result??m.error)){error('Return an ID and exactly one result or error object.');return;}
      const call=pending.get(m.id);
      if(!call){error('Match the pending request ID and type; do not answer notifications.');return;}
      if(channel && channel===call.channel || channel==='stdin' && call.channel!=='stdout') error('Check request and response stream directions.');
      pending.delete(m.id);
      if('error' in m){error('Resolve the server RPC error before retrying.');return;}
      if(call.method==='initialize'){
        initialized=true;
        if(typeof m.result.protocolVersion!=='string'||m.result.protocolVersion!==call.params?.protocolVersion) error('Confirm client support for the negotiated protocol version.');
        if(!object(m.result.capabilities?.tools)) error('Declare the tools capability.');
      }
      if(call.method==='tools/list'){
        if(!listed) latency=stamp===undefined?null:+stamp;
        listed=true;
        if(!Array.isArray(m.result.tools)) error('Return a tools array.');
        else for(const tool of m.result.tools){
          if(typeof tool?.name!=='string'||!tool.name||tool.inputSchema?.type!=='object'){error('Provide a tool name and object inputSchema.');continue;}
          try { bytes+=new TextEncoder().encode(JSON.stringify(tool.inputSchema)).length; }
          catch { error('Reduce schema nesting.'); }
        }
      }
    }
    frames++;
  });
  if(!initialized||!notified||!listed) fail('Capture initialize, notifications/initialized and tools/list through the final response.');
  if(pending.size) fail(`Resolve ${pending.size} unanswered request(s); check for ID drift.`);
  if(latency===null) fail('Timestamp the discovery response with elapsed ms since launch.');
  else if(latency>timeout) fail('Startup timeout: defer expensive work until tools/call.');
  if(bytes>limit) fail('Trim schema descriptions or replace large enums with lookup tools.');
  return {grade:issues.size?'FAIL':'PASS',frames,contamination,stderr,latency,timeout,bytes,limit,checklist:issues.size?[...issues]:['Keep logs on stderr and rerun the probe after changes.']};
}
let report;
function render(){
  report=inspect($('log').value,+$('timeout').value,+$('limit').value);
  $('feedback').textContent='';
  $('grade').textContent=report.grade;
  $('grade').className=report.grade==='FAIL'?'fail':'';
  $('frames').textContent=`${report.frames} frames · ${report.contamination} polluted · ${report.stderr} stderr`;
  for(const [id,bar,value,max,unit] of [['latency','timeBar',report.latency,report.timeout,'ms'],['bytes','sizeBar',report.bytes,report.limit,'B']]){
    $(id).textContent=`${value??'Unknown'} / ${max} ${unit}`;
    $(bar).max=Math.max(1,max);$(bar).value=value??0;
  }
  $('actions').replaceChildren(...report.checklist.slice(0,50).map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
  if(report.checklist.length>50) $('feedback').textContent='Showing first 50 issues. Export for all.';
}
function load(n){$('log').value=sample(n);render();}
[...$('samples').children].forEach((button,i)=>button.onclick=()=>load(i));
for(const id of ['log','timeout','limit']) $(id).oninput=render;
$('run').onclick=render;
$('reset').onclick=()=>{$('timeout').value=3000;$('limit').value=8192;load(0);};
async function copy(text){
  try {await navigator.clipboard.writeText(text);$('feedback').textContent='Copied.';}
  catch { $('feedback').textContent='Clipboard unavailable. Select and copy manually.'; }
}
$('cli').onclick=()=>copy($('command').textContent);
$('copyChecklist').onclick=()=>copy(report.checklist.join('\n'));
$('export').onclick=()=>{
  const link=document.createElement('a');link.download='stdio-health.json';
  link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
load(0);
