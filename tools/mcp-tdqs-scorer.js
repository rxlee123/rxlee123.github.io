(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const samples = {
    minimal: { tools: [
      { name: 'run', description: 'Run stuff', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } },
      { name: 'get', description: 'Get file', inputSchema: { type: 'object', properties: { filePath: { type: 'string' } } } }
    ] },
    partial: { tools: [
      { name: 'search_docs', description: 'Search published articles by keyword and return matching page titles.',
        inputSchema: { type: 'object', properties: {
          query: { type: 'string', description: 'Keyword or phrase to look up.', examples: ['rate limits'] },
          limit: { type: 'integer', maximum: 25 }
        }, required: ['query'] } },
      { name: 'read_article', description: 'Read an article.',
        inputSchema: { type: 'object', properties: {
          slug: { type: 'string', description: 'Article identifier from search results.', maxLength: 80 }
        }, required: ['slug'] } }
    ] },
    production: { tools: [
      { name: 'find_tickets', description: 'List support tickets for a queue and return their IDs, subjects and latest status.',
        inputSchema: { type: 'object', properties: {
          queue: { type: 'string', description: 'Team that owns the tickets.', enum: ['billing', 'support'], examples: ['billing'] },
          limit: { type: 'integer', description: 'Maximum tickets per page.', minimum: 1, maximum: 50, default: 10 }
        }, required: ['queue'], additionalProperties: false } },
      { name: 'summarize_ticket', description: 'Summarize the discussion on one ticket, including open questions and next steps.',
        inputSchema: { type: 'object', properties: {
          ticket_id: { type: 'string', description: 'Exact ID returned by find_tickets.', maxLength: 24, examples: ['TKT-1284'] },
          sections: { type: 'array', description: 'Sections to include in the summary.', items: { type: 'string', enum: ['history', 'next_steps'] }, maxItems: 2, examples: [['history']] }
        }, required: ['ticket_id'], additionalProperties: false } }
    ] }
  };

  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const text = value => typeof value === 'string' ? value.trim() : '';
  const concrete = value => value != null && (typeof value !== 'string' || !!text(value));
  const fixed = schema => Object.hasOwn(schema, 'const') || (Array.isArray(schema.enum) && schema.enum.length > 0);
  const limitKey = new Map([['string', 'maxLength'], ['number', 'maximum'], ['integer', 'maximum'], ['array', 'maxItems'], ['object', 'maxProperties']]);
  const round = n => Math.round((n + 1e-10) * 10) / 10;
  const grade = n => n >= 4.5 ? 'A' : n >= 4 ? 'B' : n >= 3 ? 'C' : n >= 2 ? 'D' : 'F';
  const generic = new Set(['get', 'set', 'do', 'run', 'tool', 'execute', 'process', 'fetch', 'search', 'update', 'helper', 'action', 'doit']);
  const categories = ['Tool description', 'Parameter descriptions', 'Examples or defaults', 'Input bounds', 'Distinct tools', 'Input hygiene'];
  const weights = [1, 1, 1, 1, 0.5, 0.5];

  function bounded(schema) {
    if (fixed(schema) || schema.type === 'boolean') return true;
    const key = limitKey.get(schema.type);
    if (!key) return false;
    return key === 'maximum' ? Number.isFinite(schema[key]) : Number.isInteger(schema[key]) && schema[key] >= 0;
  }

  function overlaps(a, b) {
    if (!a.size || !b.size || Math.min(a.size, b.size) < 0.8 * Math.max(a.size, b.size)) return false;
    let shared = 0;
    for (const word of a) if (b.has(word)) shared++;
    return shared / (a.size + b.size - shared) >= 0.8;
  }

  function parse(source) {
    if (source.length > 500000) throw Error('Limit the input to 500,000 characters.');
    let data;
    try { data = JSON.parse(source); }
    catch { throw Error('Invalid JSON. Check quotes, commas and closing brackets.'); }
    const tools = Array.isArray(data) ? data : data?.tools ?? data?.result?.tools;
    if (!Array.isArray(tools) || !tools.length) throw Error('Paste a nonempty tools array or a tools/list response.');
    if (tools.length > 200) throw Error('Score up to 200 tools at a time.');
    let fields = 0;
    return tools.map((tool, i) => {
      if (!record(tool) || !text(tool.name)) throw Error(`Tool ${i + 1} needs a nonempty string name.`);
      const schema = tool.inputSchema;
      const properties = schema?.properties;
      if (properties !== undefined && !record(properties)) throw Error(`Tool ${i + 1}: properties must be a JSON object.`);
      const params = Object.entries(properties ?? {});
      fields += params.length;
      if (fields > 2000) throw Error('Score up to 2,000 parameters at a time.');
      const name = text(tool.name);
      const description = text(tool.description);
      return { name, description, schema, params,
        key: name.toLowerCase().replace(/[\s._-]/g, ''),
        words: new Set(description.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) };
    });
  }

  function scoreTool(tool, index, tools) {
    const { name, description, schema, params, key, words } = tool;
    const fixes = [];
    const length = Array.from(description).length;
    const concise = length >= 40 && length <= 500;
    const clear = words.size >= 6 && !/\b(todo|tbd|stuff|things)\b/i.test(description);
    if (!concise) fixes.push(`Use 40–500 characters for the tool description (currently ${length}).`);
    if (!clear) fixes.push('Describe the action and returned data in at least six distinct words. Replace placeholders.');

    const sameName = tools.findIndex((other, i) => i !== index && other.key === key);
    const similar = tools.findIndex((other, i) => i !== index && overlaps(words, other.words));
    const vague = !key || generic.has(key);
    if (vague) fixes.push('Replace the generic tool name with a verb and resource, such as find_tickets.');
    if (sameName !== -1) fixes.push(`Name overlaps tool #${sameName + 1}. Make the resource or action distinct.`);
    if (similar !== -1) fixes.push(`Description overlaps tool #${similar + 1}. Explain when to choose each tool.`);

    const valid = record(schema) && schema.type === 'object';
    const noInputs = valid && !params.length && schema.additionalProperties === false;
    let hygiene = valid;
    if (!valid) fixes.push('Declare inputSchema with type “object” and list its properties.');
    else if (!params.length && !noInputs) fixes.push('List input properties or set additionalProperties to false for a no-input tool.');
    let documented = 0, illustrated = 0, limited = 0;
    for (const [field, spec] of params) {
      const p = record(spec) ? spec : {};
      if (text(p.description)) documented++;
      else fixes.push(`${field}: describe the expected value and its purpose.`);
      if (concrete(p.default) || (Array.isArray(p.examples) && p.examples.some(concrete))) illustrated++;
      else fixes.push(`${field}: supply concrete examples or a meaningful default.`);
      if (bounded(p)) limited++;
      else fixes.push(`${field}: add ${limitKey.get(p.type) || 'a type and bound'} or restrict values with an enum.`);
      const tokens = field.replace(/([a-z])([A-Z])/g, '$1_$2').split(/[^a-zA-Z]+/);
      if (tokens.some(t => /^(cmd|command|shell|script|path|filepath|cwd|directory|filename)s?$/i.test(t)) && !fixed(p)) {
        hygiene = false;
        fixes.push(`${field}: avoid raw shell or path inputs. Map allowed IDs to operations or files on the server.`);
      }
    }
    const coverage = count => params.length ? count / params.length : Number(noInputs);
    const distinct = !vague && sameName < 0 && similar < 0;
    const values = [(Number(concise) + Number(clear)) / 2, coverage(documented), coverage(illustrated), coverage(limited), distinct ? 0.5 : 0, hygiene ? 0.5 : 0];
    const total = values.reduce((sum, n) => sum + n, 0);
    const score = round(total);
    const breakdown = categories.map((label, i) => ({ label, points: +values[i].toFixed(4), max: weights[i] }));
    return { total, report: { name, score, grade: grade(score), parameters: params.length, breakdown, fixes } };
  }

  function audit(source) {
    const results = parse(source).map(scoreTool);
    const score = round(results.reduce((sum, row) => sum + row.total, 0) / results.length);
    return { rubric: 'RannyX MCP TDQS v1 · independent heuristic', score, grade: grade(score), tools: results.map(row => row.report) };
  }

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  const points = item => `${item.label}: ${item.points}/${item.max}`;
  function card(tool, index) {
    const box = element('div', '', 'card');
    const heading = element('div', '', 'heading');
    heading.append(element('h3', `#${index + 1} ${tool.name}`), element('strong', `${tool.score.toFixed(1)} / 5 · ${tool.grade}`));
    const bar = element('div', '', 'points');
    bar.setAttribute('aria-hidden', 'true');
    const details = element('details');
    details.append(element('summary', `Point breakdown · ${tool.parameters} parameter${tool.parameters === 1 ? '' : 's'}`));
    for (const item of tool.breakdown) {
      const segment = element('span');
      segment.title = points(item);
      const fill = element('i');
      fill.style.width = `${item.points / item.max * 100}%`;
      segment.append(fill);
      bar.append(segment);
      details.append(element('div', points(item), item.points < item.max ? 'deduction' : ''));
    }
    box.append(heading, bar, details);
    if (tool.fixes.length) {
      const list = element('ul');
      for (const fix of tool.fixes) list.append(element('li', fix));
      box.append(list);
    } else box.append(element('p', 'All six checks passed.', 'note'));
    return box;
  }

  // Keep user-supplied labels on one line and literal in Markdown renderers.
  const literal = value => value.replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}[\]()#+.!<>|&~-]/g, '\\$&');
  function markdown(report) {
    const lines = ['# MCP tool quality audit', '', report.rubric, '', `Overall: ${report.score.toFixed(1)} / 5 · Grade ${report.grade}`];
    report.tools.forEach((tool, i) => {
      lines.push('', `## ${i + 1}. ${literal(tool.name)} — ${tool.score.toFixed(1)} / 5 · Grade ${tool.grade}`, '',
        tool.breakdown.map(points).join(' · '), '', ...tool.fixes.map(fix => `- ${literal(fix)}`));
      if (!tool.fixes.length) lines.push('All six checks passed.');
    });
    return lines.join('\n') + '\n';
  }

  let current;
  const buttons = document.querySelectorAll('[data-sample]');
  const exports = document.querySelectorAll('#exports button');
  function clearFeedback() {
    $('feedback').textContent = '';
    $('manual').hidden = true;
    $('manual').value = '';
  }
  function update(sample) {
    clearFeedback();
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.sample === sample)));
    current = null;
    $('error').textContent = '';
    try { current = audit($('source').value); }
    catch (error) { $('error').textContent = error.message; }
    $('source').setAttribute('aria-invalid', String(!current));
    exports.forEach(button => { button.disabled = !current; });
    $('score').textContent = current ? `${current.score.toFixed(1)} / 5` : '—';
    $('grade').textContent = current ? `Grade ${current.grade}` : '';
    $('count').textContent = current ? `${current.tools.length} tool${current.tools.length === 1 ? '' : 's'}` : '';
    $('cards').replaceChildren(...(current ? current.tools.map(card) : []));
    $('cards').scrollTop = 0;
  }
  function load(sample) {
    $('source').value = JSON.stringify(samples[sample], null, 2);
    $('source').scrollTop = 0;
    update(sample);
  }
  async function exportReport(button) {
    const report = current;
    if (!report) return;
    clearFeedback();
    const json = button.id.endsWith('Json');
    const format = json ? 'JSON' : 'Markdown';
    const content = json ? JSON.stringify(report, null, 2) : markdown(report);
    if (button.id.startsWith('save')) {
      const link = element('a');
      link.href = URL.createObjectURL(new Blob([content], { type: json ? 'application/json' : 'text/markdown' }));
      link.download = `mcp-tdqs-audit.${json ? 'json' : 'md'}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return;
    }
    try {
      await navigator.clipboard.writeText(content);
      if (report === current) $('feedback').textContent = `${format} copied.`;
    } catch {
      if (report !== current) return;
      $('feedback').textContent = `Clipboard unavailable. Copy the selected ${format} below.`;
      $('manual').value = content;
      $('manual').hidden = false;
      $('manual').focus();
      $('manual').select();
    }
  }
  exports.forEach(button => button.addEventListener('click', () => exportReport(button)));
  buttons.forEach(button => button.addEventListener('click', () => load(button.dataset.sample)));
  $('source').addEventListener('input', () => update());
  $('reset').addEventListener('click', () => load('partial'));
  load('partial');
})();
