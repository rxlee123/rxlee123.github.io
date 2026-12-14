(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const string = v => typeof v === 'string' && v.trim().length > 0;
  const has = (v, key) => Object.hasOwn(v, key);
  const codes = new Map([
    [-32700, 'Parse error'], [-32600, 'Invalid Request'], [-32601, 'Method not found'],
    [-32602, 'Invalid params'], [-32603, 'Internal error']
  ]);
  const defaultVersion = '2025-06-18';
  const initialize = protocolVersion => ({jsonrpc: '2.0', id: 1, method: 'initialize', params: {
    protocolVersion, capabilities: {}, clientInfo: {name: 'stdio-check', version: '1.0'}
  }});
  const call = (id, city) => ({jsonrpc: '2.0', id, method: 'tools/call', params: {name: 'forecast', arguments: {city}}});
  const reply = (id, result) => ({jsonrpc: '2.0', id, result});
  const ndjson = (...lines) => lines.map(line => JSON.stringify(line)).join('\n');
  const samples = {
    healthy: ndjson(
      initialize(defaultVersion),
      reply(1, {protocolVersion: defaultVersion, capabilities: {tools: {}}, serverInfo: {name: 'weather', version: '1.2'}}),
      {jsonrpc: '2.0', method: 'notifications/initialized'},
      {jsonrpc: '2.0', id: 2, method: 'tools/list'},
      reply(2, {tools: [{name: 'forecast', description: 'Get today’s weather for a city.', inputSchema: {type: 'object', properties: {city: {type: 'string'}}, required: ['city']}}]}),
      call(3, 'Lisbon'), reply(3, {content: [{type: 'text', text: 'Lisbon: 21 °C, clear.'}]})
    ),
    mismatch: ndjson(
      call('a', 42), {jsonrpc: '2.0', id: 'a', error: {code: -32602, message: 'city must be a string'}},
      call('b', 'Lisbon'), reply('b', {isError: true, content: [{type: 'text', text: 'Weather service unavailable.'}]}),
      call('c', 'Porto'), {jsonrpc: '2.0', id: 'c', error: {code: -32602, message: 'Invalid city'}, result: {isError: true, content: []}}
    ),
    broken: [
      'INFO server ready', '{"jsonrpc":"2.0","id":1,"method":"tools/list",', '"params":{}}',
      '{"id":2,"method":"tools/list"}', '{"jsonrpc":"2.0","result":{"tools":[]}}',
      '{"jsonrpc":"2.0","id":3,"method":"notifications/initialized"}',
      '{"jsonrpc":"2.0","method":"resources/read","params":{"uri":"file:///notes.txt"}}'
    ].join('\n')
  };

  function checkRequest(row, msg, fail, warn) {
    const {method, params} = msg;
    const notification = typeof method === 'string' && method.startsWith('notifications/');
    const needsId = ['initialize', 'tools/list', 'tools/call', 'resources/read', 'prompts/get'].includes(method);
    row.kind = notification || (!has(msg, 'id') && !needsId) ? 'Notification' : 'Request';
    if (!string(method)) fail('method must be a nonempty string.');
    else row.method = method;
    if (typeof method === 'string' && method.startsWith('rpc.')) fail('The rpc. prefix is reserved by JSON-RPC.');
    if (notification && has(msg, 'id')) warn('Notification with id: remove id. Notifications receive no reply.');
    if (needsId && !has(msg, 'id')) fail('Missing id: this MCP method requires a request.');
    if (has(msg, 'result') || has(msg, 'error')) fail('Do not combine method with result or error.');
    if (has(msg, 'params') && !object(params)) fail('Use an object for MCP params.');
    if (method === 'initialize' && !(string(params?.protocolVersion) && object(params?.capabilities) &&
        string(params?.clientInfo?.name) && string(params?.clientInfo?.version))) {
      fail('initialize needs protocolVersion, capabilities and clientInfo with name and version.');
    }
    if (method === 'tools/call' || method === 'prompts/get') {
      if (!string(params?.name)) fail('Supply params.name.');
      if (params?.arguments !== undefined && !object(params.arguments)) fail('params.arguments must be an object.');
    }
    if (method === 'resources/read' && !string(params?.uri)) fail('Supply params.uri for the resource.');
    if (method === 'tools/list' && params?.cursor !== undefined && typeof params.cursor !== 'string') fail('Use a string for params.cursor.');
  }

  function checkResponse(row, msg, fail, warn) {
    const {error, result} = msg;
    if (!has(msg, 'id')) fail('Missing id: echo the request id on the response.');
    if (has(msg, 'isError')) fail('Place isError inside a tools/call result, not on the message.');
    if (has(msg, 'params')) fail('params belongs on the request, not the response.');
    if (has(msg, 'error') === has(msg, 'result')) fail('Provide exactly one of result or error, never both.');
    if (has(msg, 'error')) {
      row.kind = 'Protocol error';
      if (!object(error) || !Number.isSafeInteger(error.code) || typeof error.message !== 'string') {
        fail('error needs an integer code and a string message.');
      } else {
        row.code = error.code;
        const label = codes.get(error.code) || (error.code >= -32099 && error.code <= -32000 ? 'Server error' : 'Nonstandard code');
        warn(`${error.code} ${label}: protocol error.${error.code === -32602 ? ' Check request parameters before retrying.' : ''}`);
      }
    }
    if (!has(msg, 'result')) return;
    if (!object(result)) return fail('MCP result must be an object.');
    if (has(result, 'isError')) {
      if (typeof result.isError !== 'boolean') fail('result.isError must be a boolean.');
      if (row.method && row.method !== 'tools/call') warn('isError is expected on tools/call results.');
      if (result.isError === true) {
        if (!has(msg, 'error')) row.kind = 'Tool failure';
        warn('isError: true means tool execution failed. Return it inside result, not as a protocol error.');
      }
    }
    const list = new Map([['tools/list', 'tools'], ['tools/call', 'content'], ['resources/read', 'contents'], ['prompts/get', 'messages']]).get(row.method);
    if (list && !Array.isArray(result[list])) fail(`Expected an array at result.${list}.`);
    if (row.method === 'initialize' && !(string(result.protocolVersion) && object(result.capabilities) &&
        string(result.serverInfo?.name) && string(result.serverInfo?.version))) {
      fail('Expected protocolVersion, capabilities and serverInfo with name and version.');
    }
  }

  function analyze(text, strict) {
    if (!text.trim()) throw new Error('Paste a JSON message or choose a sample.');
    if (text.length > 500000) throw new Error('Limit input to 500,000 characters.');
    const lines = text.replace(/\n$/, '').split('\n');
    if (lines.length > 1000) throw new Error('Limit input to 1,000 lines.');
    let frames = lines.map((raw, i) => ({raw, line: i + 1}));
    if (!strict && lines.length > 1) {
      // Only collapse a complete JSON object. Never join fragments within a transcript.
      try {
        if (object(JSON.parse(text))) frames = [{raw: text, line: lines.findIndex(line => line.trim()) + 1}];
      } catch { /* Check each physical line separately. */ }
    }
    const transcript = frames.length > 1;
    const pending = new Map(), seen = new Map();
    let version;
    const rows = frames.map(({raw, line}) => {
      const row = {line, kind: 'Invalid frame', status: 'pass', diagnostics: []};
      const fail = message => { row.status = 'fail'; row.diagnostics.push({level: 'fail', message}); };
      const warn = message => {
        if (row.status === 'pass') row.status = 'warn';
        row.diagnostics.push({level: 'warn', message});
      };
      let msg;
      try { msg = JSON.parse(raw); } catch {
        fail(!raw.trim() ? 'Blank stdio frame. Remove the empty line.' :
          'Invalid JSON (-32700). Check framing: one object per line, escape embedded newlines as \\n and move logs to stderr.');
        return row;
      }
      if (!object(msg)) {
        fail('Expected one JSON-RPC object, not a batch, array or primitive.');
        return row;
      }
      if (msg.jsonrpc !== '2.0') fail('Missing or incorrect jsonrpc: use the string "2.0".');
      const {id} = msg;
      const valid = typeof id === 'string' || Number.isSafeInteger(id);
      const request = has(msg, 'method');
      if (valid || id === null) row.id = id;
      if (has(msg, 'id') && !valid) {
        if (!request && id === null && has(msg, 'error')) warn('Null id: cannot pair this protocol error.');
        else fail('Use a string or safe integer for the MCP id.');
      }
      if (request) {
        checkRequest(row, msg, fail, warn);
        if (row.kind === 'Request' && valid) {
          if (seen.has(id)) fail(`Duplicate request id, first used on line ${seen.get(id)}.`);
          else {
            seen.set(id, line);
            pending.set(id, row);
          }
        }
        const date = msg.params?.protocolVersion;
        if (msg.method === 'initialize' && typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) version ??= date;
      } else {
        row.kind = 'Response';
        const peer = pending.get(id);
        if (peer) {
          row.method = peer.method;
          row.pair = peer.line;
          peer.pair = line;
          pending.delete(id);
        } else if (valid && transcript) {
          fail(seen.has(id) ? 'Duplicate response: request already answered.' : 'No matching earlier request. Check id value and type.');
        }
        checkResponse(row, msg, fail, warn);
      }
      return row;
    });
    if (transcript) for (const row of pending.values()) {
      if (row.status === 'pass') row.status = 'warn';
      row.diagnostics.push({level: 'warn', message: 'No response found for this request.'});
    }
    const counts = {pass: 0, warn: 0, fail: 0};
    rows.forEach(row => counts[row.status]++);
    return {mode: transcript ? 'Stdio' : 'Single message', counts, rows, version: version || defaultVersion};
  }

  const source = $('source'), timeline = $('timeline');
  const buttons = document.querySelectorAll('[data-sample]');
  let report, revision = 0;
  function element(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  }
  const identity = row => row.kind + (has(row, 'id') ? ` · id ${JSON.stringify(row.id)}` : '') + (row.pair ? ` ↔ line ${row.pair}` : '');
  function renderRow(row) {
    const item = document.createElement('li');
    item.dataset.line = row.line;
    const jump = element('button', `Line ${row.line}`);
    jump.append(element('strong', row.status, row.status));
    jump.onclick = () => {
      const lines = source.value.split('\n');
      const start = lines.slice(0, row.line - 1).reduce((n, s) => n + s.length + 1, 0);
      source.focus();
      source.setSelectionRange(start, start + lines[row.line - 1].length);
    };
    const body = document.createElement('div');
    if (row.method) body.append(element('div', row.method, 'method'));
    body.append(element('div', identity(row), 'detail'));
    for (const {level, message} of row.diagnostics) body.append(element('div', `${level}: ${message}`, level));
    item.append(jump, body);
    return item;
  }
  function render(sample) {
    revision++;
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sample === sample)));
    $('manual').hidden = true;
    $('manual').value = $('reportFeedback').textContent = $('feedback').textContent = $('error').textContent = $('summary').textContent = '';
    timeline.replaceChildren();
    timeline.scrollTop = 0;
    report = null;
    try { report = analyze(source.value, $('strict').checked); }
    catch (error) { $('error').textContent = error.message; }
    document.querySelectorAll('#exports button').forEach(b => b.disabled = !report);
    if (report) {
      const {pass, warn, fail} = report.counts;
      $('summary').textContent = `${report.mode} · ${pass} pass · ${warn} warn · ${fail} fail`;
      timeline.append(...report.rows.map(renderRow));
    }
    const probe = JSON.stringify(initialize(report?.version || defaultVersion));
    $('smoke').textContent = `printf '%s\\n' '${probe}' | docker run -i --rm my-mcp-server:local`;
  }
  function markdown() {
    const entries = report.rows.map(row => {
      const label = `${row.method || ''} ${identity(row)}`.replace(/`/g, '\\u0060').replace(/[\r\n]/g, ' ');
      return `- Line ${row.line} **${row.status}**: \`${label.trim()}\`` +
        row.diagnostics.map(d => `\n  - ${d.level}: ${d.message}`).join('');
    });
    return `# MCP JSON-RPC diagnostics\n\n${$('summary').textContent}\n\n${entries.join('\n')}\n`;
  }
  async function copy(text, label) {
    const current = ++revision;
    $('manual').hidden = true;
    $('feedback').textContent = $('reportFeedback').textContent = '';
    try {
      await navigator.clipboard.writeText(text);
      if (revision === current) $(label === 'Command' ? 'feedback' : 'reportFeedback').textContent = `${label} copied.`;
    } catch {
      if (revision !== current) return;
      $('feedback').textContent = `Clipboard unavailable. Copy the selected ${label} manually.`;
      $('manual').hidden = false;
      $('manual').value = text;
      $('manual').focus();
      $('manual').select();
    }
  }
  for (const [name, label, ext, mime, text] of [
    ['Markdown', 'Markdown', 'md', 'text/markdown', markdown],
    ['Json', 'JSON', 'json', 'application/json', () => JSON.stringify(report, null, 2)]
  ]) {
    $('copy' + name).onclick = () => copy(text(), label);
    $('save' + name).onclick = () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text()], {type: mime}));
      link.download = `mcp-jsonrpc-report.${ext}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
  }
  function load(name) {
    source.value = samples[name];
    source.scrollTop = 0;
    $('strict').checked = false;
    render(name);
  }
  $('copySmoke').onclick = () => copy($('smoke').textContent, 'Command');
  buttons.forEach(b => b.onclick = () => load(b.dataset.sample));
  $('reset').onclick = () => load('healthy');
  $('strict').onchange = source.oninput = () => render();
  load('healthy');
})();
