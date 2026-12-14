'use strict';
const $ = id => document.getElementById(id);
const fields = [...$('inputs').querySelectorAll('input,select')];
const presets = {
  local: [1, 3, 'Sequential', 120, 1, 2000, 96, 0],
  team: [6, 4, 'Parallel Fan-Out', 350, 12, 1600, 256, 1],
  risk: [25, 8, 'Parallel Fan-Out', 600, 10, 5000, 384, 2]
};
function render() {
  const invalid = fields.find(f => !f.validity.valid);
  $('notice').textContent = $('report').value = '';
  $('exports').hidden = $('results').hidden = Boolean(invalid);
  $('error').textContent = invalid ? `${invalid.labels[0].textContent}: enter a whole number from ${invalid.min} to ${invalid.max}.` : '';
  if (invalid) return;
  const inputs = Object.fromEntries(fields.map(f => [f.id, f.type === 'number' ? f.valueAsNumber : f.value]));
  const {concurrent_agents:a, tools_per_turn:t, execution_mode:mode, tool_p95_ms:p95,
    worker_pool_size:w, client_timeout_ms:limit, ram_mb_per_worker:ram, max_retries:r} = inputs;
  const serial = mode === 'Sequential';
  const wave = p95 * (1 + r);
  const sequential_ms = Math.ceil(a / w) * t * wave;
  const parallel_ms = Math.ceil(a * t / w) * wave;
  const turn_p95_ms = serial ? sequential_ms : parallel_ms;
  const headroom_ms = limit - turn_p95_ms;
  const status = headroom_ms <= 0 ? 'TIMEOUT RISK' : 5 * headroom_ms < limit ? 'TIGHT' : 'PASS';
  const busy = Math.min(w, serial ? a : a * t);
  const peak_pct = +(100 * busy / w).toFixed(2);
  const memory_mb = Math.ceil(w * ram * 13 / 10);
  const metrics = {status, turn_p95_ms, headroom_ms, sequential_ms, parallel_ms, peak_pct, memory_mb};
  const pct = ms => `${ms * 100 / Math.max(limit, sequential_ms, parallel_ms)}%`;
  $('results').style.setProperty('--deadline', pct(limit));
  $('serialBar').style.width = pct(sequential_ms);
  $('parallelBar').style.width = pct(parallel_ms);
  $('seq').textContent = `${sequential_ms} ms`;
  $('par').textContent = `${parallel_ms} ms`;
  $('deadline').textContent = `Vertical mark: ${limit} ms timeout`;
  $('badge').className = 'badge ' + (status === 'PASS' ? 'pass' : status === 'TIGHT' ? 'tight' : 'fail');
  $('badge').textContent = status;
  $('latency').textContent = `${turn_p95_ms} ms`;
  $('margin').textContent = `${mode}: ${headroom_ms} ms headroom (${(100 * headroom_ms / limit).toFixed(1)}%).`;
  $('peak').textContent = `${peak_pct}% (${busy}/${w})`;
  $('memory').textContent = `${memory_mb} MB / ${(memory_mb / 1024).toFixed(2)} GB`;
  $('waves').textContent = `${turn_p95_ms / wave} waves × ${wave} ms each, allowing ${1 + r} attempts per call.`;
  const assumptions = $('model').textContent;
  const compose = `# Merge into existing services. Map example variables to your app.
services:
  mcp:
    mem_limit: ${memory_mb}m
    environment:
      WORKER_POOL_SIZE: "${w}"
  client:
    environment:
      CLIENT_TIMEOUT_MS: "${limit}"
      MAX_RETRIES: "${r}"`;
  const markdown = ['# MCP turn budget', ...Object.entries({...inputs, ...metrics}).map(([k,v]) => `- ${k}: ${v}`), '', assumptions].join('\n');
  $('report').value = [compose, markdown, JSON.stringify({inputs, metrics, assumptions}, null, 2)][$('format').selectedIndex];
}
function load(key) {
  fields.forEach((field, i) => field.value = presets[key][i]);
  $('format').selectedIndex = 0;
  render();
}
for (const key of Object.keys(presets)) $(key).onclick = () => load(key);
$('reset').onclick = () => load('team');
$('inputs').oninput = $('format').onchange = render;
$('copyPlan').onclick = async () => {
  const report = $('report');
  try {
    await navigator.clipboard.writeText(report.value);
    $('notice').textContent = 'Copied.';
  } catch {
    report.focus();
    report.select();
    $('notice').textContent = 'Text selected. Use your device’s Copy command.';
  }
};
load('team');
