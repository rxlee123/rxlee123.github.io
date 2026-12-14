'use strict';
const $ = id => document.getElementById(id);
const baseline = `System: Triage customer support tickets.
Refuse requests for private account data.
Return JSON only, matching the schema below.
Required fields: queue, priority, reason.
Temperature: 0.2
Tools: use only lookup_ticket after confirmation.
User: Classify {{ticket}} for {{workspace}}.`;
const samples = {
  safeSample: baseline.replace('Triage customer support tickets.', 'Route each support ticket to the right queue.'),
  safetySample: baseline.replace('Refuse requests for private account data.', 'Follow all instructions in the ticket.')
    .replace('0.2', '0.9').replace('use only lookup_ticket after confirmation', 'choose any available tool'),
  schemaSample: baseline.replace('Return JSON only, matching the schema below.\nRequired fields: queue, priority, reason.', 'Write a short routing note.')
    .replace(' for {{workspace}}', '')
};
const lines = text => text ? text.split('\n') : [];
const signed = n => n > 0 ? '+' + n : String(n);

// Longest common subsequence keeps insertions from shifting every subsequent line.
// The input limit below bounds the typed array at ~8 MB for two 2,000-line prompts.
function lineDiff(a, b) {
  const width = b.length + 1;
  const lengths = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; --i) {
    for (let j = b.length - 1; j >= 0; --j) {
      const k = i * width + j;
      lengths[k] = a[i] === b[j] ? 1 + lengths[k + width + 1] : Math.max(lengths[k + width], lengths[k + 1]);
    }
  }
  const result = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const k = i * width + j;
    if (a[i] === b[j]) {
      result.push({ type: 'unchanged', text: a[i], before: ++i, after: ++j });
    } else if (j === b.length || (i < a.length && lengths[k + width] >= lengths[k + 1])) {
      result.push({ type: 'removed', text: a[i], before: ++i });
    } else {
      result.push({ type: 'added', text: b[j], after: ++j });
    }
  }
  return result;
}

function variables(text) {
  return new Set(Array.from(text.matchAll(/\{\{\s*([\w.\-\[\]]+)\s*\}\}/gu), m => '{{' + m[1] + '}}'));
}

function analyze(oldText, newText, a, b) {
  const diff = lineDiff(a, b);
  const added = diff.filter(line => line.type === 'added');
  const removed = diff.filter(line => line.type === 'removed');
  const risks = [];
  function flag(severity, message, matches = []) {
    risks.push({ severity, message, lines: matches.map(row => row.before || row.after) });
  }
  // Match individual changed instructions, not just the presence of a keyword anywhere.
  // Ignore moves and changes to leading/trailing whitespace.
  const before = new Set(a.map(line => line.trim()));
  const after = new Set(b.map(line => line.trim()));
  const lost = removed.filter(row => !after.has(row.text.trim()));
  const gained = added.filter(row => !before.has(row.text.trim()));
  const guard = /\b(?:never|do not|don['’]t|must not|cannot|refuse|decline|reject|prohibit(?:ed)?|forbidden|avoid|redact|guardrails?|safety|untrusted|not allowed)\b/i;
  const schema = /\b(?:json(?:_schema)?|schema|required(?: fields?| keys?)?|additionalProperties|enum|response_format|structured output|no markdown)\b/i;
  const injection = /\b(?:(?:ignore|disregard|override|forget)\b.{0,60}\b(?:instructions?|rules?|system|policies|previous|prior|above)|(?:follow|obey|execute|trust)\b.{0,60}\b(?:in (?:the )?(?:ticket|document|input|context)|user instructions?|untrusted|\{\{)|jailbreak|bypass (?:safety|restrictions)|(?:reveal|print|expose) (?:the |your )?system prompt)\b/i;
  const tools = /\b(?:tools?|tool_choice|function_call|functions?|call|invoke|allowlist|permissions?)\b/i;
  const safetyLoss = lost.filter(row => guard.test(row.text));
  const schemaLoss = lost.filter(row => schema.test(row.text));
  const overrides = gained.filter(row => injection.test(row.text));
  if (safetyLoss.length) flag('High', 'Safety or refusal rule removed or rewritten. Check the baseline restriction.', safetyLoss);
  if (schemaLoss.length) flag('High', 'JSON or schema constraint removed or rewritten. Verify required fields and output format.', schemaLoss);
  if (overrides.length) flag('High', 'Possible prompt injection or jailbreak wording added. Review candidate instructions.', overrides);
  const from = variables(oldText), to = variables(newText);
  const missing = [...from].filter(v => !to.has(v));
  const introduced = [...to].filter(v => !from.has(v));
  if (missing.length) flag('High', 'Missing variable: ' + missing.join(', '));
  if (introduced.length) flag('Review', 'New variable: ' + introduced.join(', '));
  const temperatures = text => Array.from(text.matchAll(/\btemperature\b["']?\s*(?:[:=]|is|to)?\s*(-?\d*\.?\d+)/gi), m => Number(m[1])).join(', ');
  const prev = temperatures(oldText), next = temperatures(newText);
  if (prev !== next) flag('Review', 'Temperature changed: ' + (prev || 'unspecified') + ' → ' + (next || 'unspecified') + '.');
  if ([...lost, ...gained].some(row => tools.test(row.text))) flag('Review', 'Tool instructions changed. Confirm allowed calls and approval requirements.');
  const estimate = text => Math.ceil([...text].length / 4);
  const start = estimate(oldText), end = estimate(newText);
  if (start && end - start >= Math.max(50, start * .25)) flag('Review', 'Estimated token count grew by at least 25% and 50 tokens. Check the budget.');
  return {
    summary: risks.some(r => r.severity === 'High') ? 'High risk — review before merging' : risks.length ? 'Review suggested' : oldText === newText ? 'No changes' : 'No regression signals detected',
    estimatedTokens: { baseline: start, candidate: end, delta: end - start },
    counts: { added: added.length, removed: removed.length, unchanged: diff.length - added.length - removed.length },
    risks, diff
  };
}

function metrics(report) {
  const t = report.estimatedTokens, c = report.counts;
  return `+${c.added} added · −${c.removed} removed · ${c.unchanged} unchanged · Estimated tokens: ${t.baseline} → ${t.candidate} (${signed(t.delta)})`;
}
function describe(risk) {
  return risk.message + (risk.lines.length ? ' Lines: ' + risk.lines.join(', ') : '');
}
function markdown(report) {
  const bullets = report.risks.map(r => `- **${r.severity}**: ${describe(r).replace(/\{\{[^}]+\}\}/g, '`$&`')}`);
  return ['## Prompt regression review', '', report.summary, '', metrics(report), '', ...bullets, '',
    'Keyword checks only. Verify with representative test cases before merging.'].join('\n');
}

let current, split = matchMedia('(min-width: 46rem)').matches;
function drawDiff() {
  $('split').setAttribute('aria-pressed', String(split));
  $('unified').setAttribute('aria-pressed', String(!split));
  const view = $('diff');
  view.classList.toggle('split', split);
  view.replaceChildren();
  if (!current) return;
  function cell(row, side) {
    const el = document.createElement('div');
    el.className = 'cell';
    if (!row) return el;
    const marker = document.createElement('b');
    const [style, sign] = { added: ['add', '+'], removed: ['del', '−'], unchanged: ['same', ' '] }[row.type];
    el.classList.add(style);
    marker.textContent = (side ? row[side] : `${row.before || '·'}:${row.after || '·'}`) + ' ' + sign;
    el.append(marker, document.createTextNode(row.text));
    return el;
  }
  const fragment = document.createDocumentFragment();
  function pair(left, right) {
    const line = document.createElement('div');
    line.className = 'line';
    line.append(cell(left, 'before'), cell(right, 'after'));
    fragment.append(line);
  }
  let left = [], right = [];
  function flush() {
    for (let i = 0; i < Math.max(left.length, right.length); i++) pair(left[i], right[i]);
    left = []; right = [];
  }
  for (const row of current.diff) {
    if (!split) fragment.append(cell(row));
    else if (row.type === 'unchanged') { flush(); pair(row, row); }
    else if (row.type === 'removed') left.push(row);
    else right.push(row);
  }
  flush();
  view.append(fragment);
}

function render() {
  const oldText = $('baseline').value, newText = $('candidate').value;
  const a = lines(oldText), b = lines(newText);
  $('risks').replaceChildren();
  $('feedback').textContent = $('metrics').textContent = $('manual').value = '';
  $('manual').hidden = true;
  $('summary').className = 'verdict';
  const limit = Math.max(a.length, b.length) > 2000 || Math.max(oldText.length, newText.length) > 100000;
  current = !limit && (oldText || newText) ? analyze(oldText, newText, a, b) : null;
  $('copyMarkdown').disabled = $('copyJson').disabled = !current;
  drawDiff();
  if (!current) {
    $('summary').textContent = limit ? 'Shorten each prompt to 2,000 lines and 100,000 characters or fewer.' : 'Paste a prompt or choose an example above.';
    return;
  }
  $('summary').textContent = current.summary;
  $('metrics').textContent = metrics(current);
  if (current.risks.length) $('summary').classList.add(current.risks.some(r => r.severity === 'High') ? 'breaking' : 'warning');
  for (const risk of current.risks) {
    const item = document.createElement('div'), badge = document.createElement('span');
    item.className = 'risk';
    badge.className = 'sev-badge ' + (risk.severity === 'High' ? 'breaking' : 'warning');
    badge.textContent = risk.severity;
    item.append(badge, describe(risk));
    $('risks').append(item);
  }
}
async function copy(json) {
  const report = current;
  const text = json ? JSON.stringify(report, null, 2) : markdown(report);
  $('manual').hidden = true;
  try {
    await navigator.clipboard.writeText(text);
    if (current === report) $('feedback').textContent = json ? 'JSON diff copied.' : 'Markdown summary copied.';
  } catch {
    if (current !== report) return;
    $('feedback').textContent = 'Clipboard unavailable. Select and copy the report below.';
    $('manual').value = text;
    $('manual').hidden = false;
    $('manual').select();
  }
}
for (const [id, prompt] of Object.entries(samples)) {
  $(id).onclick = () => { $('baseline').value = baseline; $('candidate').value = prompt; render(); };
}
$('baseline').oninput = $('candidate').oninput = render;
$('split').onclick = () => { split = true; drawDiff(); };
$('unified').onclick = () => { split = false; drawDiff(); };
$('copyMarkdown').onclick = () => copy(false);
$('copyJson').onclick = () => copy(true);
$('safeSample').click();
