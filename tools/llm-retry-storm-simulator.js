(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const jitter = 'Exponential + Full Jitter';
  const breaker = 'Exponential + Circuit Breaker';
  const healthy = {
    requests_per_min: 240, rate_limit_429_pct: 6, max_retries: 3,
    backoff_strategy: jitter, base_delay_ms: 500, circuit_breaker_error_pct: 40,
    avg_input_tokens: 1500, avg_output_tokens: 300, input_price_per_1m: 2, output_price_per_1m: 8
  };
  const presets = {
    healthy,
    herd: { ...healthy, requests_per_min: 1800, rate_limit_429_pct: 80, max_retries: 6,
      backoff_strategy: 'Exponential', base_delay_ms: 250 },
    loop: { ...healthy, requests_per_min: 3600, rate_limit_429_pct: 90, max_retries: 10,
      avg_input_tokens: 8000, avg_output_tokens: 900, backoff_strategy: breaker }
  };

  // The probability of reaching retry n is p^n. A single stratified draw
  // selects the retry depth; a separate seeded stream samples each wait.
  function percentile(schedule, useJitter) {
    if (!useJitter) {
      const tail = schedule.filter(row => row.reach > 0.05);
      return tail[tail.length - 1].mean_total_ms;
    }
    let seed = 381;
    const sample = new Float64Array(10000);
    for (let i = 0; i < sample.length; i++) {
      const quantile = (i + 0.5) / sample.length;
      for (let n = 1; n < schedule.length && quantile < schedule[n].reach; n++) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        sample[i] += schedule[n].max_ms * seed / 4294967296;
      }
    }
    return Math.round(sample.sort()[9499]);
  }

  function simulate(inputs) {
    const { backoff_strategy: strategy, requests_per_min: rpm, base_delay_ms: base } = inputs;
    const p = inputs.rate_limit_429_pct / 100;
    const open = strategy === breaker && inputs.rate_limit_429_pct >= inputs.circuit_breaker_error_pct;
    const retries = open ? 0 : inputs.max_retries;
    const schedule = [];
    let extra = 0, total = 0;
    for (let n = 0; n <= retries; n++) {
      const reach = p ** n;
      const max = !n ? 0 : Math.min(60000, strategy === 'Fixed' ? base : base * 2 ** (n - 1));
      const min = strategy === jitter ? 0 : max;
      total += (min + max) / 2;
      if (n) extra += reach;
      schedule.push({ retry: n, reach, calls_per_min: reach * rpm, min_ms: min, max_ms: max, mean_total_ms: total });
    }
    const factor = 1 + extra;
    const risk = factor >= 3 ? 'Critical' : factor >= 1.5 ? 'Storm' : factor >= 1.1 ? 'Elevated' : 'Low';
    const price = (inputs.avg_input_tokens * inputs.input_price_per_1m +
      inputs.avg_output_tokens * inputs.output_price_per_1m) / 1e6;
    const costs_usd = {};
    for (const [period, minutes] of Object.entries({ hour: 60, day: 1440, month: 43200 })) {
      const baseline = price * rpm * minutes;
      costs_usd[period] = { baseline, storm: baseline * factor, waste: baseline * extra };
    }
    return {
      inputs, amplification: factor, risk, breaker_open: open, exhausted_pct: 100 * p ** (retries + 1),
      p95_retry_ms: percentile(schedule, strategy === jitter), costs_usd, schedule,
      assumptions: 'Independent constant 429 rate. Full token price per attempt, not actual billing. 30-day month. Sleep only across all requests, capped at 60s per retry; jitter uses 10,000 seeded samples. Open breaker suppresses retries only.'
    };
  }

  function python(c) {
    return `import random

MAX_RETRIES = ${c.max_retries}
BASE_MS = ${c.base_delay_ms}
STRATEGY = "${c.backoff_strategy}"
OPEN_AT_PCT = ${c.backoff_strategy === breaker ? c.circuit_breaker_error_pct : 'None'}


def retry_delay_s(retry, observed_429_pct, retry_after_s=0):
    """After a 429, return seconds to wait or None to stop."""
    if not 1 <= retry <= MAX_RETRIES:
        return None
    if OPEN_AT_PCT is not None and observed_429_pct >= OPEN_AT_PCT:
        return None
    scale = 1 if STRATEGY == "Fixed" else 2 ** (retry - 1)
    delay = min(60, BASE_MS * scale / 1000)
    if STRATEGY == "${jitter}":
        delay = random.uniform(0, delay)
    return max(retry_after_s, delay)`;
  }

  const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const money = n => n > 0 && n < 0.01 ? '<$0.01' : dollars.format(n);
  const wait = row => row.min_ms === row.max_ms ? row.max_ms : `0–${row.max_ms}`;
  const periodNames = { hour: 'Hour', day: 'Day', month: 'Month' };
  function markdown(r) {
    return [
      '# LLM retry-storm simulation', '',
      `Risk: **${r.risk}** · Amplification: ${r.amplification.toFixed(3)}× · p95 retry wait: ${r.p95_retry_ms} ms`,
      `Breaker open: ${r.breaker_open} · Exhausted: ${number.format(r.exhausted_pct)}%`, '', r.assumptions, '',
      '## Inputs', ...Object.entries(r.inputs).map(([key, value]) => `- ${key}: ${value}`), '',
      '| USD | Baseline | Storm | Waste |', '|---|---:|---:|---:|',
      ...Object.entries(r.costs_usd).map(([unit, c]) => `| ${unit} | ${money(c.baseline)} | ${money(c.storm)} | ${money(c.waste)} |`), '',
      '| Retry | Calls/min | Wait (ms) | Mean total (ms) |', '|---|---:|---:|---:|',
      ...r.schedule.map(row => `| ${row.retry} | ${number.format(row.calls_per_min)} | ${wait(row)} | ${row.mean_total_ms} |`)
    ].join('\n');
  }

  function addRow(table, values) {
    const row = el(table).insertRow();
    for (const value of values) row.insertCell().textContent = value;
    return row;
  }
  function render(r) {
    const badge = el('risk');
    badge.textContent = badge.dataset.risk = r.risk;
    badge.className = 'badge ' + (r.risk === 'Low' ? 'pass' : r.risk === 'Critical' ? 'fail' : '');
    const prefix = r.inputs.backoff_strategy !== breaker ? '' : r.breaker_open ? 'Circuit open. Retries paused. ' : 'Circuit closed. ';
    el('status').textContent = `${prefix}${number.format(r.inputs.requests_per_min * r.amplification)} calls/min. ${number.format(r.exhausted_pct)}% still rate-limited after the last attempt.`;
    el('factor').textContent = r.amplification.toFixed(3) + '×';
    el('p95').textContent = number.format(r.p95_retry_ms) + ' ms';
    el('costs').replaceChildren();
    for (const [period, cost] of Object.entries(r.costs_usd)) {
      const row = addRow('costs', [periodNames[period], money(cost.baseline), money(cost.storm), money(cost.waste)]);
      for (const cell of row.cells) cell.dataset.label = row.closest('table').tHead.rows[0].cells[cell.cellIndex].textContent;
    }
    el('waste').textContent = `${money(r.costs_usd.day.waste)} per day in potential retry waste`;
    el('schedule').replaceChildren();
    for (const row of r.schedule) {
      const tr = addRow('schedule', [row.retry ? `Retry ${row.retry}` : 'Original', number.format(row.calls_per_min), wait(row), number.format(row.mean_total_ms)]);
      const bar = document.createElement('i');
      bar.style.width = `${row.reach * 100}%`;
      tr.cells[1].append(bar);
    }
    el('python').textContent = python(r.inputs);
  }

  let report;
  function clearFeedback() {
    el('manual').hidden = true;
    el('manual').value = el('feedback').textContent = '';
  }
  function update(preset) {
    clearFeedback();
    for (const button of document.querySelectorAll('[data-preset]')) {
      button.setAttribute('aria-pressed', String(button.dataset.preset === preset));
    }
    const useBreaker = el('backoff_strategy').value === breaker;
    el('threshold').hidden = el('circuit_breaker_error_pct').disabled = !useBreaker;
    const inputs = {};
    const errors = [];
    for (const key of Object.keys(healthy)) {
      const field = el(key);
      if (field.disabled) continue;
      inputs[key] = field.type === 'number' ? field.valueAsNumber : field.value;
      field.setAttribute('aria-invalid', String(!field.validity.valid));
      if (!field.validity.valid) {
        errors.push(`${field.labels[0].textContent}: enter ${field.step === '1' ? 'a whole number' : 'a number'} from ${field.min} to ${field.max}.`);
      }
    }
    el('error').textContent = errors.join(' ');
    report = errors.length ? null : simulate(inputs);
    el('risk').hidden = el('config').hidden = el('results').hidden = !report;
    if (report) render(report);
    else el('status').textContent = 'Fix the highlighted inputs to resume the simulation.';
  }
  function load(name) {
    for (const [key, value] of Object.entries(presets[name])) el(key).value = value;
    update(name);
  }
  el('settings').addEventListener('input', () => update());
  el('settings').addEventListener('submit', event => event.preventDefault());
  el('reset').onclick = () => load('healthy');
  for (const button of document.querySelectorAll('[data-preset]')) button.onclick = () => load(button.dataset.preset);

  const formats = { Python: r => python(r.inputs), Markdown: markdown, Json: r => JSON.stringify(r, null, 2) };
  for (const [name, format] of Object.entries(formats)) {
    el('copy' + name).onclick = async () => {
      if (!report) return;
      clearFeedback();
      const current = report;
      const text = format(current);
      el('copy' + name).closest('section').append(el('feedback'), el('manual'));
      try {
        await navigator.clipboard.writeText(text);
        if (report === current) el('feedback').textContent = `${name === 'Json' ? 'JSON' : name} copied.`;
      } catch {
        if (report !== current) return;
        el('feedback').textContent = 'Clipboard unavailable. Copy the selected text manually.';
        el('manual').value = text;
        el('manual').hidden = false;
        el('manual').focus();
        el('manual').select();
        el('manual').scrollIntoView({ block: 'center' });
      }
    };
    if (name === 'Python') continue;
    el('save' + name).onclick = () => {
      if (!report) return;
      const json = name === 'Json';
      const blob = new Blob([format(report)], { type: json ? 'application/json' : 'text/markdown' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `llm-retry-storm.${json ? 'json' : 'md'}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    };
  }
  load('healthy');
})();
