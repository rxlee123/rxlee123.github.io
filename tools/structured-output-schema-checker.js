'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const pretty = data => JSON.stringify(data, null, 2);
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const ticket = {type:'string', description:'Issue tracker key', examples:['APP-37']};
  const priority = {type:'string', enum:['normal','urgent'], description:'Routing priority', examples:['urgent']};
  const presets = {
    clean: {type:'object', properties:{ticket, priority}, required:['ticket','priority'], additionalProperties:false},
    gaps: {type:'object', properties:{ticket, routing:{type:'object', description:'Queue assignment', examples:[{priority:'normal'}], properties:{priority}}}, required:['ticket']},
    nested: {type:'object', properties:{filter:{type:'object', properties:{region:{type:'string'}, city:{type:'string'}},
      patternProperties:{'^tag_':{type:'string'}}, dependentRequired:{city:['region']},
      allOf:[{minProperties:1}], oneOf:[{required:['region']},{required:['tag_team']}]},
      next:{$ref:'#',description:'Optional fallback search'}}}
  };
  const pointer = key => key.replaceAll('~','~0').replaceAll('/','~1');
  function inspect(root, mode, normalize = false) {
    const strict = mode === 'openai';
    const issues = [], nodes = new Map(), refs = [];
    const add = (path, hint, fail = false) => {
      if (issues.length >= 1000) throw Error('Too many findings. Check a smaller schema.');
      issues.push({severity:fail ? 'FAIL' : 'WARN', path, hint});
    };
    function visit(node, path, depth) {
      if (depth > 64 || path.length > 2000) throw Error('Schema nesting or path too long. Check a smaller schema.');
      nodes.set(path, []);
      const issue = (key, hint, fail) => add(`${path}/${key}`, hint, fail);
      const child = (schema, key, declaration = false) => {
        const dest = `${path}/${key}`;
        if (!declaration) nodes.get(path).push(dest);
        visit(schema, dest, depth + 1);
      };
      if (!object(node)) {
        if (typeof node !== 'boolean' || strict) add(path,'Use a schema object here.',true);
        return;
      }
      if (path === '#' && node.type !== 'object') issue('type','Set root type to "object"; wrap non-object output in a named property.',true);
      if (path === '#' && strict && 'anyOf' in node) issue('anyOf','Move the root union into a property.',true);
      if ('$ref' in node) refs.push([path,node.$ref]);
      for (const key of ['patternProperties','dependentRequired','allOf','oneOf','dependentSchemas','if','then','else','not']) {
        if (!(key in node)) continue;
        const hint = strict ? 'Unsupported in this strict profile. Use explicit properties or enforce the constraint in application code.'
          : mode === 'mcp' ? 'Valid Draft 2020-12 keyword. Check client support before sharing with strict providers.'
          : 'Check tool support for this constraint; validate it in your application too.';
        issue(key, hint, strict);
      }
      if ('properties' in node && !object(node.properties)) issue('properties','Map field names to schemas.',true);
      const props = object(node.properties) ? node.properties : {};
      const names = Object.keys(props);
      const required = Array.isArray(node.required) ? node.required : [];
      const keys = new Set(required);
      if ('required' in node && (!Array.isArray(node.required) || keys.size !== required.length || required.some(v => typeof v !== 'string'))) issue('required','Use an array of unique property names.',true);
      const isObject = node.type === 'object' || (Array.isArray(node.type) && node.type.includes('object')) || 'properties' in node;
      if (isObject) {
        if (normalize) {
          if (object(node.additionalProperties) || required.some(k => !Object.hasOwn(props,k))) {
            throw Error(`Review ${path} manually: normalization would discard a schema or required key.`);
          }
          node.additionalProperties = false;
          node.required = names;
        }
        if (node.additionalProperties !== false) issue('additionalProperties', strict ? 'Set additionalProperties to false.' : 'Open object: use false if extra keys should be rejected.', strict);
        if (strict && !normalize) {
          for (const name of names) if (!keys.has(name)) issue('required',`Add ${JSON.stringify(name)} to required. Allow null if the value may be absent.`,true);
          for (const name of keys) if (!Object.hasOwn(props,name)) issue('required',`Declare ${JSON.stringify(name)} under properties or remove it from required.`,true);
        }
      }
      for (const [name, field] of Object.entries(props)) {
        const key = `properties/${pointer(name)}`;
        if (object(field)) {
          if (typeof field.description !== 'string' || !field.description.trim()) issue(`${key}/description`,'Describe what this field means.');
          if (!('example' in field) && !(Array.isArray(field.examples) && field.examples.length)) issue(`${key}/examples`,'Add an example to your documentation or test fixtures.');
        }
        child(field,key);
      }
      for (const key of ['$defs','definitions','patternProperties','dependentSchemas']) {
        if (object(node[key])) for (const [name,value] of Object.entries(node[key])) child(value,`${key}/${pointer(name)}`,key === '$defs' || key === 'definitions');
      }
      for (const key of ['items','contains','propertyNames','not','if','then','else','unevaluatedProperties','additionalProperties']) {
        if (key in node && !(key === 'additionalProperties' && typeof node[key] === 'boolean')) child(node[key],key);
      }
      for (const key of ['allOf','oneOf','anyOf','prefixItems']) {
        if (Array.isArray(node[key])) node[key].forEach((value,i) => child(value,`${key}/${i}`));
      }
    }
    visit(root,'#',1);
    // Resolve only known schema pointers. Never fetch URLs or expand recursive data.
    for (const [path, ref] of refs) {
      if (typeof ref !== 'string') add(path+'/$ref','Use a string reference.',true);
      else if (!nodes.has(ref)) add(path+'/$ref','Reference not resolved locally. Check the target separately.');
      else nodes.get(path).push(ref);
    }
    const active = new Set(), done = new Set(), referencePaths = new Set(refs.map(([path]) => path));
    function cycles(path) {
      if (done.has(path)) return;
      active.add(path);
      for (const target of nodes.get(path)) {
        if (active.has(target)) {
          const origin = [...active].reverse().find(key => referencePaths.has(key));
          add(origin+'/$ref','Recursive $ref chain. Check depth limits and provide a terminating case.');
        }
        else cycles(target);
      }
      active.delete(path);
      done.add(path);
    }
    nodes.forEach((_,path) => cycles(path));
    return issues;
  }
  let report;
  function exportReport() {
    $('notice').textContent = '';
    $('report').value = !report ? '' : $('format').value === 'JSON' ? pretty(report) :
      [`# ${report.status}: ${report.target}`, '', ...report.issues.map(i => `- ${i.severity} ${JSON.stringify(i.path)}: ${i.hint}`.replace(/[\\`*_<>\[\]]/g,'\\$&'))].join('\n');
  }
  function check() {
    const source = $('source').value;
    $('preview').hidden = true;
    $('normalize').setAttribute('aria-expanded','false');
    $('normalized').value = $('schemaNotice').textContent = '';
    $('issues').replaceChildren();
    report = null;
    try {
      if (source.length > 100000) throw Error('Limit: 100,000 characters.');
      const schema = JSON.parse(source);
      if (!object(schema)) throw Error('Paste a JSON Schema object with type "object".');
      const issues = inspect(schema,$('mode').value);
      const status = issues.some(i => i.severity === 'FAIL') ? 'FAIL' : issues.length ? 'WARN' : 'PASS';
      report = {target:$('mode').selectedOptions[0].text, status, issues};
      $('message').textContent = issues.length ? `${issues.length} finding${issues.length === 1 ? '' : 's'} in the original schema` : 'No issues found by this profile. Test with your target model before shipping.';
      for (const {severity,path,hint} of issues) {
        const item = document.createElement('li'), code = document.createElement('code'), label = document.createElement('b');
        label.textContent = severity;
        label.className = severity === 'FAIL' ? 'sev-error' : 'sev-warning';
        code.append(label,path);
        item.append(code,hint);
        $('issues').append(item);
      }
    } catch (error) {
      $('message').textContent = error instanceof SyntaxError ? `Invalid JSON: ${error.message}` : error.message;
    }
    $('summary').textContent = report ? 'Compatibility' : 'Check your input';
    $('badge').textContent = report?.status || 'FAIL';
    $('badge').className = 'badge ' + $('badge').textContent.toLowerCase();
    $('normalize').disabled = !report || JSON.parse(source).type !== 'object';
    $('copyReport').disabled = !report;
    exportReport();
  }
  $('normalize').onclick = () => {
    const schema = JSON.parse($('source').value);
    $('preview').hidden = false;
    $('normalize').setAttribute('aria-expanded','true');
    try {
      inspect(schema,'openai',true);
      const remaining = inspect(schema,'openai');
      $('review').textContent = `After normalization: ${remaining.filter(i=>i.severity==='FAIL').length} strict failures, ${remaining.filter(i=>i.severity==='WARN').length} warnings.`;
      $('normalized').value = pretty(schema);
    } catch (error) { $('review').textContent = error.message; }
    $('copySchema').disabled = !$('normalized').value;
    $('normalized').focus();
  };
  function copy(button, field, notice) {
    $(button).onclick = async () => {
      const text = $(field).value;
      try {
        await navigator.clipboard.writeText(text);
        if ($(field).value === text) $(notice).textContent = 'Copied.';
      } catch {
        if ($(field).value !== text) return;
        $(field).focus(); $(field).select();
        $(notice).textContent = 'Selected for manual copy. Press Ctrl/Cmd+C or tap Copy.';
      }
    };
  }
  copy('copyReport','report','notice');
  copy('copySchema','normalized','schemaNotice');
  $('format').onchange = exportReport;
  $('source').oninput = () => { $('preset').value = 'custom'; check(); };
  $('mode').onchange = check;
  function load() {
    $('source').value = pretty(presets[$('preset').value]);
    $('mode').value = $('preset').value === 'nested' ? 'mcp' : 'openai';
    check();
  }
  $('preset').onchange = load;
  $('reset').onclick = () => { $('preset').value = 'clean'; $('format').value = 'Markdown'; load(); };
  $('reset').click();
})();
