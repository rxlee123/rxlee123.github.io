(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const schedules = {
    daily: [30, '17 8 * * *'], twice: [60, '17 8,20 * * *'],
    hourly: [720, '17 * * * *'], weekly: [4, '17 8 * * 1'], custom: [null, null]
  };
  const count = n => n.toLocaleString('en-US');
  const money = n => n.toLocaleString('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 6});
  const buttons = document.querySelectorAll('[data-copy], [data-save]');
  let exports;

  function workflow(actor, cron) {
    const schedule = cron ? `\n  schedule:\n    - cron: '${cron}'` : '';
    return `# https://gist.github.com/rxlee123/dc73348be760a32b989b89b13afc5f38
name: Monitor public data
on:
  workflow_dispatch:${schedule}
permissions:
  contents: read
jobs:
  monitor:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - run: python3 apify_monitor_client.py --self-test
      - name: Run metered Actor
        if: vars.ENABLE_PAID_RUNS == 'true'
        env:
          APIFY_API_TOKEN: \${{ secrets.APIFY_API_TOKEN }}
        run: >-
          python3 apify_monitor_client.py --run
          --actor ${actor}
          --input input.json --format markdown
          >> "$GITHUB_STEP_SUMMARY"`;
  }

  function clearCopy() {
    $('feedback').textContent = '';
    $('manual').hidden = true;
    $('manual').value = '';
  }

  function update() {
    clearCopy();
    exports = null;
    const actor = $('actor').value;
    const custom = actor === 'custom';
    const name = $('actor').selectedOptions[0].text;
    const cadence = $('cadence').value;
    const [preset, cron] = schedules[cadence];
    $('runs').readOnly = preset !== null;
    if (preset !== null) $('runs').value = preset;

    const errors = [];
    function read(id, min, max, places = 0) {
      const field = $(id);
      const raw = field.value.trim();
      const number = Number(raw);
      const valid = (places ? /^(?:\d+\.?\d*|\.\d+)$/.test(raw) : /^\d+$/.test(raw)) &&
        (raw.split('.')[1] || '').length <= places && number >= min && number <= max;
      field.setAttribute('aria-invalid', String(!valid));
      if (!valid) {
        const precision = places ? `up to ${places} decimals` : 'whole numbers only';
        errors.push(`${field.labels[0].textContent}: enter ${min} to ${count(max)} (${precision}).`);
      }
      return number;
    }
    const events = read('events', 0, 1000000);
    const price = read('price', 0.000001, 1000, 6);
    const runs = read('runs', 1, 100000);
    const rate = read('rate', 0, 100000, 2);
    const hours = read('hours', 0, 10000, 2);
    // Work in integer millionths of a dollar, including the free-event boundary.
    const micro = Math.round(price * 1e6);
    const volume = events * runs;
    const cost = volume * micro;
    if (!errors.length && !Number.isSafeInteger(cost * 12)) errors.push('Annual estimate too large. Reduce volume or price.');
    const invalid = errors.length > 0;
    $('error').textContent = errors.join(' ');
    $('quote').hidden = invalid;
    $('override').hidden = invalid || custom || micro === 3000;
    buttons.forEach(button => { button.disabled = invalid || (custom && button.dataset.copy === 'yaml'); });
    $('yaml').hidden = invalid || custom;
    $('yaml').textContent = '';
    $('scheduleNote').textContent = invalid ? 'Correct the inputs to generate a workflow.' :
      custom ? 'Estimate only. This client supports the five listed monitors. Select one to generate a workflow.' :
      cron ? 'Cron uses UTC. Actual runs vary by calendar month.' : 'Custom count: manual dispatch only. Choose a preset to include a cron schedule.';
    if (invalid) return;

    const labor = Math.round(rate * 100) * Math.round(hours * 100) * 100;
    const net = labor - cost;
    const roi = cost ? Number((100 * net / cost).toFixed(2)) : null;
    const capacity = Math.floor(5000000 / micro);
    const covered = Math.min(volume, capacity);
    const after = Math.max(0, cost - 5000000) / 1e6;
    const report = {
      actor, cadence, events_per_run: events, runs_per_month: runs, price_per_event_usd: price,
      eng_hourly_rate_usd: rate, manual_hours_saved_per_month: hours, monthly_events: volume,
      monthly_cost_usd: cost / 1e6, annual_cost_usd: cost * 12 / 1e6, cost_per_1000_usd: micro / 1000,
      monthly_manual_value_usd: labor / 1e6, monthly_net_savings_usd: net / 1e6, roi_percent: roi,
      credit_usd: 5, free_event_capacity: capacity, covered_events: covered, monthly_after_credit_usd: after,
      cron_utc: custom ? null : cron
    };
    const display = {
      monthly: money(report.monthly_cost_usd), annual: money(report.annual_cost_usd),
      volume: count(volume), thousand: money(report.cost_per_1000_usd), labor: money(report.monthly_manual_value_usd),
      net: `${money(report.monthly_net_savings_usd)} (${roi === null ? 'ROI undefined at $0 cost' : count(roi) + '%'})`,
      coverage: `$5 covers ${count(covered)} of ${count(volume)} events this month.`,
      balance: `With the full free-tier credit available: up to ${count(capacity)} whole events. Cost after credit: ${money(after)}.`
    };
    for (const [id, text] of Object.entries(display)) $(id).textContent = text;
    $('ruler').hidden = !volume;
    $('ruler').firstElementChild.style.width = (volume ? 100 * covered / volume : 0) + '%';
    $('store').href = custom ? '#sources' : `https://apify.com/rannyx/${actor}`;
    $('store').textContent = custom ? 'Compare hosted monitors' : `Open ${name} on Apify`;
    const yaml = custom ? '' : workflow(actor, cron);
    $('yaml').textContent = yaml;
    const markdown = `# ${name} — pay-per-event estimate

- ${count(events)} events/run × ${count(runs)} runs/month (${cadence}) × ${money(price)}/event
- ${display.volume} events/month at ${display.thousand} per 1,000
- PPE before credits: ${display.monthly}/month, ${display.annual}/year
- Manual work: ${hours} h × ${money(rate)}/h = ${display.labor}/month
- Monthly net savings (ROI before credits): ${display.net}
- ${display.coverage} ${display.balance}
- Excludes setup, runner and other platform costs.${custom ? '' : ` Store price: $0.003/event. ${$('store').href}`}`;
    exports = {json: JSON.stringify(report, null, 2), markdown, yaml};
  }

  for (const button of buttons) button.addEventListener('click', async () => {
    clearCopy();
    const {copy, save} = button.dataset;
    const current = exports;
    const text = current?.[copy || save];
    if (!text) return;
    if (save) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text], {type: save === 'json' ? 'application/json' : 'text/markdown'}));
      link.download = 'apify-estimate.' + (save === 'json' ? 'json' : 'md');
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return;
    }
    button.after($('feedback'), $('manual'));
    try {
      await navigator.clipboard.writeText(text);
      if (exports === current) $('feedback').textContent = 'Copied.';
    } catch {
      if (exports !== current) return;
      $('feedback').textContent = 'Clipboard unavailable. Copy the selected text manually.';
      $('manual').hidden = false;
      $('manual').value = text;
      $('manual').focus();
      $('manual').select();
    }
  });
  $('inputs').addEventListener('input', event => {
    if (event.target === $('actor') && $('actor').value !== 'custom') $('price').value = '0.003';
    update();
  });
  $('inputs').addEventListener('reset', () => setTimeout(update, 0));
  $('inputs').addEventListener('submit', event => event.preventDefault());
  update();
})();
