'use strict';
const el = id => document.getElementById(id);
const buckets = [
  ['system','System Prompt','#529be5','Remove repeated instructions.'],
  ['schemas','MCP Tool Schemas','#bf85e4','Load only tools needed for this turn.'],
  ['chunks','RAG Retrieved Chunks','#18b598','Deduplicate results and drop low-ranked chunks.'],
  ['history','Conversation History','#efad39','Summarize older turns and omit stale tool results.'],
  ['output','Reserved Output Tokens','#ef7883','Request a shorter answer before reducing the output cap.']
];
for (const [id,name,color] of buckets) {
  const row = document.createElement('label');
  row.style.setProperty('--color',color);
  row.innerHTML = `${name}<input type="number" required min="0" max="100000000" id="${id}">`;
  el('rows').append(row);
  const segment = document.createElement('span');
  segment.style.setProperty('--color',color);
  el('bar').append(segment);
}
const fmt = n => n.toLocaleString('en-US');
const money = n => n.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:12});
let json;
function render() {
  const cap = el('capacity');
  cap.disabled = el('size').value !== 'custom';
  if (cap.disabled) cap.value = el('size').value;
  el('status').textContent = el('spec').value = '';
  const invalid = el('controls').querySelector('input:invalid');
  el('results').hidden = !!invalid;
  el('error').textContent = invalid ? `${invalid.parentElement.textContent}: ${invalid.validationMessage}` : '';
  if (invalid) return;
  const windowTokens = cap.valueAsNumber;
  const counts = buckets.map(([id]) => el(id).valueAsNumber);
  const input = counts.slice(0,4).reduce((a,b)=>a+b,0);
  const total = input + counts[4], remaining = windowTokens - total;
  const utilization = +(total * 100 / windowTokens).toFixed(4);
  const rates = [el('rateIn').valueAsNumber,el('rateOut').valueAsNumber];
  const usd = (input*rates[0]+counts[4]*rates[1])/1e6;
  el('used').textContent = `${utilization}% · ${fmt(total)} / ${fmt(windowTokens)} tokens`;
  el('balance').classList.toggle('over',remaining<0);
  el('balance').textContent = remaining<0 ? `Overflow · trim ${fmt(-remaining)} tokens` : `${fmt(remaining)} tokens free`;
  el('cost').textContent = `${remaining<0?'Hypothetical (over limit): ':''}${money(usd)} per request · ${money(usd*1000)} per 1,000 requests`;
  counts.forEach((n,i)=>el('bar').children[i].style.width = `${100*n/Math.max(windowTokens,total)}%`);
  const largest = buckets[counts.indexOf(Math.max(...counts))];
  el('tip').textContent = total ? `Largest share: ${largest[1]}. ${largest[3]}` : 'Add prompt tokens and reserve space for a reply.';
  const tokens = Object.fromEntries(buckets.map(([id],i)=>[id,counts[i]]));
  json = JSON.stringify({windowTokens,tokens,input,total,remaining,utilizationPct:utilization,
    trimTokens:Math.max(0,-remaining),inputUsdPerMillion:rates[0],outputUsdPerMillion:rates[1],
    fullReserveUsd:+usd.toFixed(12),perThousandUsd:+(usd*1000).toFixed(12)},null,2);
  el('spec').value = ['# Context budget',el('used').textContent,el('balance').textContent,
    ...buckets.map(([,name],i)=>`- ${name}: ${counts[i]}`),
    `USD per million (input/output): ${rates.join(' / ')}`,el('cost').textContent,el('tip').textContent].join('\n');
}
const samples = {compact:[32000,1000,3000,0,2000,2000],rag:[128000,3000,9000,42000,34000,8000],risk:[32000,2000,6000,16000,10000,4000]};
function load([size,...counts]) {
  el('size').value = size;
  buckets.forEach(([id],i)=>el(id).value=counts[i]);
  el('rateIn').value = 2;
  el('rateOut').value = 8;
  render();
}
for (const [id,sample] of Object.entries(samples)) el(id).onclick = ()=>load(sample);
el('controls').oninput = render;
el('reset').onclick = ()=>load(samples.compact);
for (const format of ['md','json']) el(format).onclick = async ()=>{
  render();
  const spec = el('spec');
  if (el('results').hidden) return;
  if (format==='json') spec.value = json;
  try {
    await navigator.clipboard.writeText(spec.value);
    el('status').textContent = 'Copied.';
  } catch {
    spec.focus(); spec.select();
    el('status').textContent = 'Copy manually: use Ctrl/Cmd+C or tap Copy.';
  }
};
load(samples.compact);
