/* build: 2026-12-14 */
'use strict';
// id, baseline passed/ms/tokens, candidate passed/ms/tokens
const samples = {
  rag: [
    ['refund-policy',true,800,640,true,700,580],
    ['cite-invoice',true,900,710,false,1150,810],
    ['no-results',true,500,320,false,650,380],
    ['region-filter',false,1100,720,true,900,680],
    ['rank-latest',true,750,610,true,900,650]
  ],
  support: [
    ['route-billing',true,490,310,true,420,260],
    ['cancel-plan',false,790,540,true,630,490],
    ['export-data',true,620,420,true,550,370]
  ]
};
function runData(label) {
  const result = new Map();
  try {
    const data = parseData($(label).value);
    const cases = data?.cases ?? data?.results ?? (Array.isArray(data) ? data : [data]);
    if (!Array.isArray(cases) || !cases.length) throw Error('Provide at least one case.');
    cases.forEach((item, index) => {
      const key = item?.id ?? item?.case_id;
      if (!['string','number'].includes(typeof key) || !String(key).trim()) throw Error(`Case ${index + 1} needs an id.`);
      const id = String(key).trim();
      if (result.has(id)) throw Error(`Duplicate id: ${id}.`);
      let pass = item.passed ?? item.pass ?? item.status;
      if (typeof pass === 'string') pass = ({pass:true, fail:false, passed:true, failed:false})[pass.toLowerCase()];
      if (typeof pass !== 'boolean') throw Error(`${id}: use passed: true or false.`);
      let tokens = item.tokens ?? item.total_tokens;
      if (tokens == null && item.input_tokens != null && item.output_tokens != null) {
        tokens = number(item.input_tokens, 'input_tokens', true) + number(item.output_tokens, 'output_tokens', true);
      }
      result.set(id, {pass, latency: item.latency_ms == null ? null : number(item.latency_ms, 'latency_ms'),
        tokens: tokens == null ? null : number(tokens, 'tokens', true)});
    });
  } catch (error) { throw Error(`${label}: ${error.message}`); }
  return result;
}
function delta(value, suffix = '') {
  if (value == null) return '—';
  return `${value > 0 ? '+' : ''}${+value.toFixed(2)}${suffix}`;
}
function compare() {
  const base = runData('baseline'), next = runData('candidate');
  const ids = new Set([...base.keys(), ...next.keys()]);
  const matched = [...base.keys()].filter(id => next.has(id));
  const means = field => {
    const paired = matched.filter(id => base.get(id)[field] != null && next.get(id)[field] != null);
    const mean = run => paired.reduce((sum, id) => sum + Number(run.get(id)[field]), 0) / paired.length;
    return {count: paired.length, diff: paired.length ? mean(next) - mean(base) : null};
  };
  const latency = means('latency'), tokens = means('tokens');
  const passRate = run => matched.filter(id => run.get(id).pass).length * 100 / matched.length;
  const rates = matched.length ? `${+passRate(base).toFixed(2)}% → ${+passRate(next).toFixed(2)}%` : 'No matching IDs';
  const summary = {
    passDelta: matched.length ? delta(passRate(next) - passRate(base), ' pp') : '—', rates,
    latDelta: delta(latency.diff, ' ms'), tokDelta: delta(tokens.diff),
    regressions: matched.filter(id => base.get(id).pass && !next.get(id).pass).length,
    coverage: `${matched.length} matched · ${next.size - matched.length} added · ${base.size - matched.length} removed. Paired measurements: ${latency.count} latency, ${tokens.count} tokens.`
  };
  for (const [id, value] of Object.entries(summary)) $(id).textContent = value;
  const report = [['Case','Baseline','Candidate','Outcome','Latency Δ','Tokens Δ'],['---','---','---','---','---','---']];
  const outcome = item => item ? (item.pass ? 'Pass' : 'Fail') : '—';
  $('rows').replaceChildren();
  for (const id of ids) {
    const a = base.get(id), b = next.get(id);
    const finding = !a ? 'Added' : !b ? 'Removed' : a.pass === b.pass ? `Still ${b.pass ? 'passing' : 'failing'}` : b.pass ? 'Fixed' : 'Regression';
    const change = (key, suffix) => a?.[key] == null || b?.[key] == null ? '—' : delta(b[key] - a[key], suffix);
    const details = [finding, change('latency',' ms'), change('tokens')];
    report.push([id, outcome(a), outcome(b), ...details]);
    if ($('onlyRegressions').checked && finding !== 'Regression') continue;
    const row = tableRow($('rows'), [id, ...details]);
    if (finding === 'Regression') row.cells[1].className = 'sev-error';
    if (finding === 'Fixed') row.cells[1].className = 'fixed';
  }
  if (!$('rows').rows.length) tableRow($('rows'), ['No pass → fail regressions.']).cells[0].colSpan = 4;
  return `# Agent evaluation diff\n\n${summary.coverage}\n\n- Pass rate: ${rates} (${summary.passDelta})\n- Regressions: ${summary.regressions}\n- Mean latency Δ: ${summary.latDelta}\n- Mean tokens Δ: ${summary.tokDelta}\n\n${markdown(report)}\n`;
}
const update = analyzer('agent-eval-diff.md', compare);
for (const [key, sample] of Object.entries(samples)) {
  $(key).onclick = () => {
    const encode = start => sample.map(row => JSON.stringify({id:row[0], passed:row[start], latency_ms:row[start+1], tokens:row[start+2]})).join('\n');
    $('baseline').value = encode(1);
    $('candidate').value = encode(4);
    $('onlyRegressions').checked = false;
    update();
  };
}
for (const id of ['baseline','candidate','onlyRegressions']) $(id).oninput = update;
$('rag').click();
