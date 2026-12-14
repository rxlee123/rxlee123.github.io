(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const groups = [
    ['Transport & authentication', 'Transport', [
      ['transport', 9, 'Restrict the transport boundary', 'Use TLS and validate origins for HTTP, or restrict local stdio to the intended OS user.'],
      ['access', 10, 'Authorize every tool call', 'Bind callers to verified identities and enforce least privilege for each tool and resource.'],
      ['tokens', 6, 'Limit credential scope', 'Issue short-lived, audience-bound credentials where needed. Never forward client tokens downstream.']
    ]],
    ['Tool poisoning & rug-pull pinning', 'Tool integrity', [
      ['review', 8, 'Review tool metadata', 'Have a maintainer approve tool descriptions and schemas. Treat tool output as data, not instructions.'],
      ['pin', 10, 'Pin approved releases', 'Record immutable artifact digests and approved tool definitions. Require fresh review when either changes.'],
      ['consent', 7, 'Confirm sensitive actions', 'Show the exact tool, destination and side effects before a user approves a sensitive operation.']
    ]],
    ['Input, shell & path injection · secret redaction', 'Input & data', [
      ['schema', 8, 'Validate arguments', 'Enforce a strict input schema with bounded sizes and reject unexpected fields.'],
      ['boundary', 10, 'Constrain shell and file access', 'Keep inputs out of shell strings and limit resolved file paths to approved directories.'],
      ['redact', 7, 'Redact sensitive data', 'Remove credentials and private fields from tool responses, errors, logs and traces.']
    ]],
    ['Container sandbox & rate-limit resilience', 'Runtime', [
      ['isolate', 10, 'Isolate the runtime', 'Run unprivileged with a read-only base, minimal mounts and restricted network access.'],
      ['limits', 8, 'Bound work per caller', 'Set per-caller rate and concurrency limits plus CPU, memory and execution budgets.'],
      ['retry', 7, 'Bound retries', 'Honor Retry-After, back off with jitter and stop at a fixed retry budget. Retry only safe operations.']
    ]]
  ];
  const controls = groups.flatMap(([domain, , rows]) => rows.map(([id, weight, title, action]) => ({id, domain, weight, title, action})));
  const presets = {
    prototype: ['transport', 'schema'],
    staging: ['transport', 'access', 'tokens', 'review', 'schema', 'boundary', 'redact', 'isolate', 'limits'],
    production: controls.map(c => c.id)
  };
  const note = 'Self-assessment only. No server was scanned. A score is not a security guarantee.';
  let format = 'md';
  let example = '';

  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  for (const [domain] of groups) {
    byId('controls').append(element('h3', domain, 'domain'));
    for (const c of controls.filter(c => c.domain === domain)) {
      const label = element('label', '', 'control');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = c.id;
      const text = element('span', '');
      text.append(element('strong', c.title), element('small', c.action));
      label.append(box, text, element('span', `${c.weight} pts`, 'weight'));
      byId('controls').append(label);
    }
  }

  function markdown(data) {
    const lines = ['# MCP security readiness review', '', data.source, data.note, '',
      `Score: ${data.score}/100 · Grade ${data.grade} · ${data.risk}`, '', '## Prioritized remediation', ''];
    data.remediation.forEach(({title, weight, action}, i) => lines.push(`${i + 1}. **${title}** (${weight} pts): ${action}`));
    if (!data.remediation.length) lines.push(byId('complete').textContent);
    for (const [domain] of groups) {
      lines.push('', `## ${domain}`, '');
      for (const c of data.controls.filter(c => c.domain === domain)) {
        lines.push(`- [${c.checked ? 'x' : ' '}] ${c.title} (${c.weight} pts)`);
      }
    }
    return lines.join('\n');
  }

  function render() {
    const rows = controls.map(c => ({...c, checked: byId(c.id).checked}));
    const remediation = rows.filter(c => !c.checked).sort((a, b) => b.weight - a.weight);
    const score = rows.reduce((sum, c) => sum + (c.checked ? c.weight : 0), 0);
    const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F';
    const risk = score >= 90 ? 'Lower risk' : score >= 70 ? 'Moderate risk' : 'High risk';
    const source = example ? `Example: ${byId('preset-' + example).textContent}` : 'Custom checklist';
    for (const key of Object.keys(presets)) byId('preset-' + key).setAttribute('aria-pressed', key === example);
    byId('score').textContent = score;
    byId('grade').textContent = grade;
    byId('badge').textContent = risk;
    byId('badge').className = 'badge ' + (score >= 90 ? 'pass' : score >= 70 ? 'sev-warning' : 'fail');
    byId('coverage').textContent = `${rows.length - remediation.length} of ${rows.length} checked`;
    byId('domains').replaceChildren();
    for (const [domain, name] of groups) {
      const row = element('div', name, 'domain-row');
      const segments = element('div', '', 'segments');
      let points = 0;
      for (const c of rows.filter(c => c.domain === domain)) {
        const part = element('span', '', c.checked ? 'met' : '');
        part.style.flex = c.weight;
        part.title = `${c.title}: ${c.checked ? 'checked' : 'open'} (${c.weight} pts)`;
        segments.append(part);
        if (c.checked) points += c.weight;
      }
      row.append(element('b', `${points}/25`), segments);
      byId('domains').append(row);
    }
    byId('first-action').textContent = remediation.length ? `First: ${remediation[0].action}` : byId('complete').textContent;
    byId('complete').hidden = !!remediation.length;
    byId('remediation').replaceChildren();
    for (const c of remediation) {
      const item = element('li', '');
      const link = element('a', c.title);
      link.href = '#' + c.id;
      item.append(link, ` (${c.weight} pts). ${c.action}`);
      byId('remediation').append(item);
    }
    const data = {source, note, score, grade, risk, controls: rows, remediation};
    byId('filename').textContent = 'SECURITY-AUDIT.' + format;
    byId('report').value = format === 'md' ? markdown(data) : JSON.stringify(data, null, 2);
    byId('report').scrollTop = 0;
    byId('message').textContent = '';
    for (const key of ['md', 'json']) {
      byId(key).classList.toggle('ghost', format !== key);
      byId(key).setAttribute('aria-pressed', format === key);
    }
  }

  function apply(key) {
    example = key;
    for (const c of controls) byId(c.id).checked = (presets[key] || []).includes(c.id);
    render();
  }
  for (const key of Object.keys(presets)) byId('preset-' + key).onclick = () => apply(key);
  byId('controls').onchange = () => { example = ''; render(); };
  byId('reset').onclick = () => { format = 'md'; apply(''); };
  for (const key of ['md', 'json']) byId(key).onclick = () => { format = key; render(); };
  byId('copy-report').onclick = async () => {
    const report = byId('report');
    const text = report.value;
    try {
      await navigator.clipboard.writeText(text);
      if (text === report.value) byId('message').textContent = 'Copied ' + byId('filename').textContent;
    } catch {
      report.focus();
      report.select();
      byId('message').textContent = 'Report selected. Copy manually with Ctrl+C, ⌘C or your device’s Copy command.';
    }
  };
  byId('download').onclick = () => {
    const link = document.createElement('a');
    const type = format === 'json' ? 'application/json' : 'text/markdown';
    link.href = URL.createObjectURL(new Blob([byId('report').value], {type}));
    link.download = byId('filename').textContent;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  apply('');
})();
