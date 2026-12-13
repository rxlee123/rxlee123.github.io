/* build: 2026-12-14 */
'use strict';
const samples = {
  rag: [
    ['Answer question','agent',0,1500],
    ['Rewrite query','llm',20,240,300,50],
    ['Vector search','retrieval',260,320],
    ['Keyword search','retrieval',260,170],
    ['Fetch citations','tool',580,120],
    ['Draft answer','llm',700,780,1200,250]
  ],
  mcp: [
    ['Plan ticket lookup','llm',0,300,400,60],
    ['MCP tools/list','tool',300,100],
    ['MCP search_issues','tool',400,1100],
    ['Retrieve comments','retrieval',1500,100],
    ['Summarize issue','llm',1600,400,1600,240]
  ]
};
const fmt = value => String(+value.toFixed(3));
const usd = value => '$' + value.toFixed(6);
function category(text) {
  if (/retriev|vector|embedding|rerank/i.test(text)) return 'Retrieval';
  if (/tool|mcp|function/i.test(text)) return 'Tool';
  if (/llm|chat|completion|generat|inference/i.test(text)) return 'LLM';
}
function parseTrace() {
  const data = parseData($('data').value);
  const spans = data?.resourceSpans?.flatMap(r => (r.scopeSpans ?? r.instrumentationLibrarySpans ?? []).flatMap(group => group.spans))
    ?? data?.spans ?? (Array.isArray(data) ? data : [data]);
  if (!Array.isArray(spans) || !spans.length) throw Error('Provide at least one span.');
  if (new Set(spans.map(s => s?.traceId ?? s?.trace_id).filter(Boolean)).size > 1) throw Error('Paste one trace ID at a time.');
  // Subtract an integer epoch before converting to floating-point milliseconds.
  const otlp = spans[0]?.startTimeUnixNano != null;
  const nanos = value => {
    if (!/^\d+$/.test(String(value)) || (typeof value === 'number' && !Number.isSafeInteger(value))) throw Error('Use decimal strings for OTLP nanosecond timestamps.');
    return BigInt(value);
  };
  const epoch = otlp ? nanos(spans[0].startTimeUnixNano) : 0n;
  return spans.map((s, index) => {
    if (typeof s?.name !== 'string' || !s.name.trim()) throw Error(`Span ${index + 1} needs a name.`);
    if (otlp !== (s.startTimeUnixNano != null)) throw Error('Use the same timestamp format for all spans.');
    const start = otlp ? Number(nanos(s.startTimeUnixNano) - epoch) / 1e6 : number(s.start_ms ?? s.startMs, 'start_ms');
    const duration = otlp ? Number(nanos(s.endTimeUnixNano) - nanos(s.startTimeUnixNano)) / 1e6 :
      (s.duration_ms ?? s.durationMs) != null ? number(s.duration_ms ?? s.durationMs, 'duration_ms') : number(s.end_ms ?? s.endMs, 'end_ms') - start;
    if (!Number.isFinite(start + duration) || duration < 0) throw Error(`${s.name}: check start and end times.`);
    const attrs = Array.isArray(s.attributes) ? Object.fromEntries(s.attributes.map(({key,value}) => [key, value?.intValue ?? value?.stringValue ?? value?.doubleValue])) : s.attributes ?? {};
    const kind = s.type ?? s.category ?? attrs['openinference.span.kind'] ?? attrs['gen_ai.operation.name'] ?? s.kind;
    const group = category(kind) ?? category(s.name) ?? 'Other';
    const input = s.input_tokens ?? s.prompt_tokens ?? attrs['gen_ai.usage.input_tokens'] ?? attrs['gen_ai.usage.prompt_tokens'];
    const output = s.output_tokens ?? s.completion_tokens ?? attrs['gen_ai.usage.output_tokens'] ?? attrs['gen_ai.usage.completion_tokens'];
    return {name:s.name, group, start, duration, input:number(input ?? 0,'input_tokens',true), output:number(output ?? 0,'output_tokens',true), usage:input != null || output != null};
  }).sort((a,b) => a.start - b.start);
}
function profile() {
  const spans = parseTrace();
  const pIn = number($('inputPrice').value,'input price'), pOut = number($('outputPrice').value,'output price');
  const origin = spans[0].start;
  const elapsed = spans.reduce((end,s) => Math.max(end, s.start + s.duration - origin), 0);
  const groups = ['LLM','Tool','Retrieval','Other'].map(name => ({name,count:0,ms:0,tokens:0}));
  const cost = (input, output) => usd((input * pIn + output * pOut) / 1e6);
  let totalIn = 0, totalOut = 0;
  const waterfall = $('waterfall');
  waterfall.replaceChildren();
  const report = [['Span','Operation','Start (ms)','Duration (ms)','Input','Output','USD'],['---','---','---','---','---','---','---']];
  let selected;
  for (const span of spans) {
    const {name,group,start,duration,input,output,usage} = span;
    const offset = start - origin, end = offset + duration;
    totalIn += input;
    totalOut += output;
    const bucket = groups.find(g => g.name === group);
    bucket.count++;
    bucket.ms += duration;
    bucket.tokens += input + output;
    const price = usage ? cost(input,output) : '—';
    report.push([name,group,fmt(offset),fmt(duration),usage ? input : '—',usage ? output : '—',price]);
    const button = document.createElement('button');
    button.className = 'span-row';
    button.dataset.category = group;
    button.setAttribute('aria-pressed','false');
    const label = document.createElement('span'), track = document.createElement('span'), time = document.createElement('span');
    label.textContent = name;
    track.className = 'track';
    const bar = document.createElement('i');
    bar.style.left = `${elapsed ? 100 * offset / elapsed : 0}%`;
    bar.style.width = `${elapsed ? 100 * duration / elapsed : 0}%`;
    track.append(bar);
    time.textContent = `${fmt(duration)} ms`;
    button.append(label,track,time);
    button.title = `${group} · ${fmt(offset)}–${fmt(end)} ms`;
    button.onclick = () => {
      selected?.setAttribute('aria-pressed','false');
      selected = button;
      button.setAttribute('aria-pressed','true');
      $('detail').textContent = `${name} · ${button.title} · ${usage ? `${input} in / ${output} out · ${price}` : 'No token usage reported'}`;
    };
    waterfall.append(button);
  }
  const bottleneck = groups.filter(g => g.name !== 'Other' && g.count).sort((a,b) => b.ms - a.ms)[0];
  const summary = bottleneck ? `Largest span total: ${bottleneck.name} · ${fmt(bottleneck.ms)} ms` : 'No LLM, tool or retrieval spans identified.';
  const price = spans.some(s => s.usage) ? cost(totalIn,totalOut) : '—';
  $('elapsed').textContent = $('end').textContent = `${fmt(elapsed)} ms`;
  $('tokens').textContent = price === '—' ? '—' : `${totalIn} / ${totalOut}`;
  $('cost').textContent = price;
  $('bottleneck').textContent = summary;
  $('rows').replaceChildren();
  const totals = [['Operation','Spans','Sum (ms)','Tokens'],['---','---','---','---']];
  for (const g of groups) {
    const row = [g.name,g.count,fmt(g.ms),g.tokens];
    totals.push(row);
    tableRow($('rows'),row);
  }
  const longest = spans.reduce((best,s) => s.group !== 'Other' && (!best || s.duration > best.duration) ? s : best, null);
  waterfall.children[Math.max(0,spans.indexOf(longest))].click();
  return `# Agent trace waterfall\n\nElapsed: ${fmt(elapsed)} ms · ${summary}\n\nReported tokens: ${totalIn} input / ${totalOut} output. Estimated cost: ${price} (USD ${pIn} input / ${pOut} output per million).\n\nSpan totals include overlap and nesting.\n\n${markdown(totals)}\n\n## Spans\n\n${markdown(report)}\n`;
}
const update = analyzer('agent-trace-waterfall.md', profile);
for (const [key,sample] of Object.entries(samples)) {
  $(key).onclick = () => {
    $('data').value = sample.map(([name,type,start_ms,duration_ms,input_tokens,output_tokens]) => JSON.stringify({name,type,start_ms,duration_ms,input_tokens,output_tokens})).join('\n');
    update();
  };
}
for (const id of ['data','inputPrice','outputPrice']) $(id).oninput = update;
$('rag').click();
