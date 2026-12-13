/* build: 2026-12-14 */
// Shared, local-only analysis and Markdown export helpers.
'use strict';
const $ = id => document.getElementById(id);
function parseData(text) {
  text = text.trim();
  if (!text) throw Error('Paste JSON or load a sample.');
  try { return JSON.parse(text); } catch {
    return text.split('\n').flatMap((line, i) => {
      if (!line.trim()) return [];
      try { return [JSON.parse(line)]; } catch { throw Error(`Invalid JSON on line ${i + 1}. Check quotes and commas.`); }
    });
  }
}
function number(value, field, integer = false) {
  if (!['string','number'].includes(typeof value) || !String(value).trim() || !Number.isFinite(+value) || +value < 0 || (integer && !Number.isSafeInteger(+value))) {
    throw Error(`Expected a non-negative ${integer ? 'integer' : 'number'} for ${field}.`);
  }
  return +value;
}
function tableRow(body, values) {
  const row = body.insertRow();
  for (const value of values) row.insertCell().textContent = value;
  return row;
}
function markdown(rows) {
  // Escape untrusted case IDs and span names, including table delimiters.
  return rows.map(row => '| ' + row.map(v => String(v).replace(/[\r\n]/g,' ').replace(/[&<>`|\\*_\[\]@]/g, ch => `&#${ch.charCodeAt(0)};`)).join(' | ') + ' |').join('\n');
}
function analyzer(filename, render) {
  let report = '';
  $('export').onclick = () => {
    const link = document.createElement('a');
    link.download = filename;
    link.href = URL.createObjectURL(new Blob([report], {type: 'text/markdown;charset=utf-8'}));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return () => {
    $('msg').textContent = '';
    try {
      report = render();
      $('results').hidden = false;
      $('export').disabled = false;
    } catch (error) {
      report = '';
      $('results').hidden = true;
      $('export').disabled = true;
      $('msg').textContent = error.message;
    }
  };
}
