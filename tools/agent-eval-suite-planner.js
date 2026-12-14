'use strict';
const $ = id => document.getElementById(id);
const fields = [...document.querySelectorAll('#inputs input, #inputs select')];
const presets = {fast:[85,10,90,12,900,1,1,4], standard:[88,5,95,30,3000,4,3,8], high:[97,1,99,50,8000,12,6,16]};
const money = n => '$'+n.toFixed(2);
let formats;
function update(){
  const values=fields.map(f=>Number(f.value));
  const [rate,drop,confidence,prs,tokens,price,seconds,workers]=values;
  const bad=fields.find(f=>!f.validity.valid);
  const error=bad ? bad.parentNode.textContent+': '+bad.validationMessage : drop>=rate ? 'Drop must be smaller than baseline.' : '';
  $('error').textContent=error;
  $('results').hidden=$('exports').hidden=!!error;
  $('status').textContent=$('output').value='';
  if(error) return;
  const p=rate/100, q=(rate-drop)/100, mid=(p+q)/2;
  const z={90:1.644854,95:1.959964,99:2.575829}[confidence];
  const n=Math.ceil(((z*Math.sqrt(2*mid*(1-mid))+.841621*Math.sqrt(p*(1-p)+q*(1-q)))/(drop/100))**2);
  const run=cases=>({cases,usd:cases*tokens*price/1e6,seconds:Math.ceil(cases/workers)*seconds});
  const smoke=run(Math.min(100,Math.ceil(n/10))), full=run(n);
  const monthly=smoke.usd*prs*52/12+full.usd*365/12;
  const rows=[['Cases',smoke.cases,n],['Cost',money(smoke.usd),money(full.usd)],['Seconds',+smoke.seconds.toFixed(3),+full.seconds.toFixed(3)]];
  $('rows').innerHTML=rows.map(([k,a,b])=>`<tr><th>${k}</th><td>${a}</td><td>${b}</td></tr>`).join('');
  $('monthly').textContent=money(monthly);
  $('compare').textContent=`Full suite on PRs only: ${money(full.usd*prs*52/12)} / month.`;
  $('warning').textContent=n*Math.min(q,1-p)<10?'Sparse outcomes: validate the normal approximation by simulation.':'';
  const yaml=`name: Agent eval
on:
  pull_request:
  schedule:
    - cron: '15 2 * * *'
permissions:
  contents: read
jobs:
  evaluate:
    runs-on: ubuntu-latest
    env:
      TIER: \${{ github.event_name == 'schedule' && 'full' || 'smoke' }}
    steps:
      - uses: actions/checkout@v4
      # Provide ${smoke.cases} smoke or ${n} full matched rows in evals/<tier>/.
      - uses: rxlee123/agent-eval-action@v1
        with:
          baseline-file: evals/\${{ env.TIER }}/baseline.jsonl
          candidate-file: evals/\${{ env.TIER }}/candidate.jsonl
          max-pass-rate-drop: '${(drop/100).toFixed(4)}'`;
  const inputs=Object.fromEntries(fields.map((f,i)=>[f.id,values[i]]));
  formats={yaml,json:JSON.stringify({inputs,power:.8,smoke,full,monthly_usd:monthly,yaml},null,2),md:`# Agent eval plan\n${rate}% baseline, ${drop} pp drop, ${confidence}% confidence, 80% power\n\n|Run|PR smoke|Nightly full|\n|---|---|---|\n${rows.map(r=>r.join(' | ')).join('\n')}\n\nMonthly: ${money(monthly)}\n\n\`\`\`yaml\n${yaml}\n\`\`\``};
  $('output').value=yaml;
}
for(const key of ['yaml','md','json']) $(key).onclick=async()=>{
  const out=$('output');out.value=formats[key];
  try{await navigator.clipboard.writeText(out.value);$('status').textContent='Copied.';}
  catch{out.focus();out.select();$('status').textContent='Select and copy manually.';}
};
for(const [id,v] of Object.entries(presets)) $(id).onclick=()=>{fields.forEach((f,i)=>f.value=v[i]);update();};
$('inputs').oninput=update;
$('reset').onclick=$('standard').onclick;
$('reset').click();
