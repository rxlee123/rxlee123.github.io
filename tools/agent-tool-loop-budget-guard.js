(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const fields = [...document.querySelectorAll('.fields input')];
  const presets = {
    normal: fields.map(el => el.defaultValue),
    quadratic: [12, 2000, 3000, 400, 3, 15, 16, 1, 500],
    runaway: [25, 4000, 4000, 800, 3, 15, 15, 0.6, 1000]
  };
  let format = 'markdown';
  // Prices have six decimal places per million tokens; accumulate in trillionths of a dollar.
  const micros = x => BigInt(Math.round(x * 1e6));
  function dollars(cost) {
    const digits = String(cost).padStart(13, '0');
    return digits.slice(0, -12) + '.' + digits.slice(-12).replace(/0+$/, '').padEnd(2, '0');
  }
  function simulate(a) {
    const {planned_steps:n, initial_context_tokens:start, tokens_added_per_step:add,
      output_tokens_per_step:out, hard_step_cap:limit} = a;
    const budget = micros(a.hard_usd_budget_cap) * 1000000n;
    const inputRate = micros(a.input_price_per_1m_usd), outputRate = micros(a.output_price_per_1m_usd);
    let total = 0n, paid = 0n, input = 0, count = 0, reason = 'Completed Within Budget';
    const steps = [];
    for (let step = 1; step <= n; step++) {
      const prompt = start + (step - 1) * add;
      input += prompt;
      total += BigInt(prompt) * inputRate + BigInt(out) * outputRate;
      if (step === count + 1) {
        if (step > limit) reason = 'Step Cap';
        else if (total > budget) reason = 'USD Cap';
        else { count++; paid = total; }
      }
      steps.push({step, prompt, cumulative_input:input, cumulative_output:step*out,
        cumulative_usd:dollars(total), guard:step <= count ? 'Run' : step === count+1 ? 'Stop' : 'Skip'});
    }
    const severity = total > 2n*budget || n > 2*limit ? 'Runaway Risk' : count < n ? 'Budget Triggered'
      : input > 0 && input >= 2*n*start ? 'Quadratic Drift' : 'Safe';
    return {inputs:a, severity, reason, cutoff_step:count < n ? count+1 : null,
      unguarded:{steps:n, usd:dollars(total)}, guarded:{steps:count, usd:dollars(paid)},
      monthly_saved_usd:dollars((total-paid)*BigInt(a.monthly_runs)), steps};
  }
  function python(a) {
    return `from decimal import Decimal

budget = Decimal("${a.hard_usd_budget_cap}")
spent = Decimal(0)
for step in range(1, ${a.planned_steps + 1}):
    if step > ${a.hard_step_cap}:
        print("Step Cap", step)
        break
    prompt = ${a.initial_context_tokens} + (step - 1) * ${a.tokens_added_per_step}
    charge = (prompt * Decimal("${a.input_price_per_1m_usd}") +
              ${a.output_tokens_per_step} * Decimal("${a.output_price_per_1m_usd}")) / 1_000_000
    if spent + charge > budget:
        print("USD Cap", step)
        break
    spent += charge
    # Call the model here, limiting output to ${a.output_tokens_per_step} tokens.
else:
    print("Completed Within Budget")
print("Reserved USD:", spent)`;
  }
  const summary = run => `${run.steps} steps · $${run.usd}`;
  function render() {
    $('feedback').textContent = '';
    const a = {};
    let error = '';
    for (const el of fields) {
      const price = el.id.endsWith('_usd') || el.id === 'hard_usd_budget_cap';
      const max = Number(el.max || 100000000);
      const valid = el.validity.valid && el.valueAsNumber <= max &&
        (price ? /^\d*(?:\.\d{1,6})?$/.test(el.value) : /^\d+$/.test(el.value));
      el.setAttribute('aria-invalid', String(!valid));
      if (!valid && !error) error = `${el.parentElement.textContent}: enter ${price ? 'a decimal (up to 6 places)' : 'a whole number'} from ${el.min} to ${max}.`;
      a[el.id] = el.valueAsNumber;
    }
    $('error').textContent = error;
    $('results').hidden = !!error;
    $('copyPython').disabled = $('copyReport').disabled = !!error;
    for (const id of ['markdown','json']) $(id).setAttribute('aria-pressed',String(id === format));
    if (error) { $('report').value = $('snippet').value = ''; return; }
    const data = simulate(a);
    const {unguarded, guarded, severity, reason, cutoff_step, steps} = data;
    $('severity').textContent = severity;
    $('severity').className = 'badge ' + (severity === 'Safe' ? 'pass' : severity === 'Runaway Risk' ? 'fail' : 'sev-badge warning');
    $('full').textContent = summary(unguarded);
    $('guarded').textContent = summary(guarded);
    $('reason').textContent = cutoff_step ? `${reason} · stop before step ${cutoff_step}` : reason;
    $('saved').textContent = `$${data.monthly_saved_usd} saved per month`;
    const points = ['0,127', ...steps.map(r => `${500*r.step/steps.length},${127-124*Number(r.cumulative_usd)/(Number(unguarded.usd)||1)}`)];
    $('allowed').setAttribute('points',points.slice(0,guarded.steps+1).join(' '));
    $('future').setAttribute('points',points.slice(guarded.steps).join(' '));
    const rows = steps.map(row => Object.values(row));
    $('steps').innerHTML = rows.map(cells => `<tr class="${cells[0] > guarded.steps ? 'blocked' : ''}"><td>${cells.join('</td><td>')}</td></tr>`).join('');
    $('snippet').value = python(a);
    $('report').value = format === 'json' ? JSON.stringify(data,null,2) : [
      '# Agent tool-loop simulation', '', `${severity}: ${$('reason').textContent}`,
      `- Unguarded Run: ${summary(unguarded)}`, `- Budget-Guarded Run: ${summary(guarded)}`,
      `- ${$('saved').textContent}`, '', ...Object.entries(a).map(([key,v])=>`- ${key}: ${v}`), '',
      '|Step|Prompt|Cumulative input|Cumulative output|Cumulative USD|Guard|','|---|---|---|---|---|---|',
      ...rows.map(cells => `|${cells.join('|')}|`)].join('\n');
  }
  function load(id) {
    fields.forEach((el,i) => el.value = presets[id][i]);
    render();
  }
  for (const id of Object.keys(presets)) $(id).onclick = () => load(id);
  for (const el of fields) el.oninput = render;
  for (const id of ['markdown','json']) $(id).onclick = () => { format = id; render(); };
  $('reset').onclick = () => { format = 'markdown'; load('normal'); };
  for (const [button,field] of [['copyReport','report'],['copyPython','snippet']]) {
    $(button).onclick = async () => {
      try {
        await navigator.clipboard.writeText($(field).value);
        $('feedback').textContent = 'Copied.';
      } catch {
        $(field).focus(); $(field).select();
        $('feedback').textContent = 'Text selected. Copy manually with Ctrl+C, ⌘C or the Copy menu.';
      }
    };
  }
  render();
})();
