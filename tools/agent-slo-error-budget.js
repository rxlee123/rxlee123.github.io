(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const fields = [...$('controls').querySelectorAll('input[type=number]:not(#custom)')];
  const presets = {
    healthy: [99.5, 100000, 1, 80, 0.012, 0.02, 2.4, 3.1],
    outage: [99, 200000, 20, 90, 0.01, 0.04, 4, 3],
    unhedged: [99.9, 50000, 4, 0, 0.015, 0, 2, 0]
  };
  const clean = n => Number(n.toPrecision(14));
  const fmt = n => n.toLocaleString('en-US', {maximumFractionDigits: 10});
  const money = n => '$' + n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 10});
  let markdown, json;

  function forecast(x) {
    const runs = x.monthly_agent_runs;
    const primary = x.primary_error_rate_pct / 100;
    const attempts = x.fallback_enabled ? primary : 0;
    const final = primary * (x.fallback_enabled ? (100 - x.fallback_recovery_pct) / 100 : 1);
    // Inputs have four decimal places in percent. Floor whole runs without binary drift.
    const allowance = 1000000 - Math.round(x.target_slo_pct * 10000);
    const budget = Number(BigInt(runs) * BigInt(allowance) / 1000000n);
    const burn = clean(final * 1000000 / allowance);
    const extra = attempts * x.fallback_cost_per_run_usd;
    return {
      allowed_failed_runs: budget,
      failures_without_fallback: clean(runs * primary),
      failures_with_policy: clean(runs * final),
      effective_reliability_pct: clean(100 - final * 100),
      burn_rate: burn,
      days_until_exhaustion: burn ? clean(30 / burn) : null,
      blended_cost_per_run_usd: clean(x.primary_cost_per_run_usd + extra),
      monthly_fallback_delta_usd: clean(runs * extra),
      effective_p95_proxy_sec: clean(x.primary_p95_sec + (attempts > 0.05 ? x.fallback_p95_sec : 0)),
      severity: burn >= 30 ? 'Breached' : burn > 1 ? 'Burn Alert' : burn >= 0.8 ? 'Warning' : 'Healthy'
    };
  }

  function update() {
    const custom = $('target_slo_pct').value === 'custom';
    $('customLabel').style.display = custom ? 'grid' : 'none';
    const invalid = [...fields, ...(custom ? [$('custom')] : [])].find(f => !f.validity.valid);
    $('results').hidden = !!invalid;
    $('status').textContent = $('error').textContent = $('report').value = '';
    if (invalid) {
      $('error').textContent = `${invalid.parentElement.textContent}: enter ${invalid.min} to ${invalid.max} in steps of ${invalid.step}.`;
      return;
    }
    const inputs = Object.fromEntries(fields.map(f => [f.id, f.valueAsNumber]));
    inputs.target_slo_pct = Number($(custom ? 'custom' : 'target_slo_pct').value);
    inputs.fallback_enabled = $('enabled').checked;
    const result = forecast(inputs);
    const {severity, burn_rate: burn, days_until_exhaustion: days} = result;
    $('badge').textContent = severity;
    $('badge').className = 'badge ' + (burn > 1 ? 'fail' : severity === 'Healthy' ? 'pass' : '');
    $('headline').textContent = `${fmt(result.effective_reliability_pct)}% reliability at ${fmt(burn)}× burn`;
    $('fill').style.width = Math.min(100, burn * 100) + '%';
    $('fill').classList.toggle('over', burn > 1);
    $('caption').textContent = `${fmt(burn * 100)}% of budget used in 30 days (bar capped at 100%)`;
    const rows = [
      ['Allowed failures', fmt(result.allowed_failed_runs)],
      ['Primary failures', fmt(result.failures_without_fallback)],
      ['Failures after policy', fmt(result.failures_with_policy)],
      ['Budget lasts', days === null ? 'No exhaustion' : fmt(days) + ' days'],
      ['Blended cost / run', money(result.blended_cost_per_run_usd)],
      ['Fallback / month', '+' + money(result.monthly_fallback_delta_usd)],
      ['Effective p95 proxy', fmt(result.effective_p95_proxy_sec) + ' s']
    ];
    $('metrics').replaceChildren(...rows.flatMap(([label, value]) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      return [dt, dd];
    }));
    const notes = [...$('controls').querySelectorAll('details p')].map(p => p.textContent);
    json = JSON.stringify({window_days: 30, inputs, result, notes}, null, 2);
    markdown = [`# 30-day agent SLO policy: ${severity}`, $('headline').textContent,
      ...rows.map(([k,v]) => `- ${k}: ${v}`), '', '## Inputs',
      ...Object.entries(inputs).map(([k,v]) => `- ${k}: ${v}`), '', ...notes].join('\n');
    $('report').value = markdown;
  }

  async function copy(text) {
    const report = $('report');
    report.value = text;
    try {
      await navigator.clipboard.writeText(text);
      if (report.value === text) $('status').textContent = 'Copied policy.';
    } catch {
      if (report.value !== text) return;
      report.focus();
      report.select();
      $('status').textContent = 'Copy manually: Ctrl/Cmd+C or use the selection menu.';
    }
  }
  function load(key) {
    const [slo, ...values] = presets[key];
    $('target_slo_pct').value = $('custom').value = slo;
    fields.forEach((field, i) => field.value = values[i]);
    $('enabled').checked = key !== 'unhedged';
    update();
  }
  for (const key of Object.keys(presets)) $(key).onclick = () => load(key);
  $('controls').oninput = update;
  $('md').onclick = () => copy(markdown);
  $('json').onclick = () => copy(json);
  $('reset').onclick = () => load('healthy');
  load('healthy');
})();
