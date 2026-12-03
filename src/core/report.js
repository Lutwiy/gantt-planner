'use strict';
const fs = require('fs');
const path = require('path');
const M = require('./model');

const SRC = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(SRC, rel), 'utf8');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function buildReport(input) {
  const plan = M.normalize(input);
  const css = ['ui/gantt.css', 'viewer/viewer.css'].map(read).join('\n');
  const js = ['core/model.js', 'ui/gantt.js', 'viewer/viewer.js'].map(read).join('\n;\n');
  if (/<\/script|<!--/i.test(js)) throw new Error('Viewer code must not contain "</script" or "<!--"');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="Gantt Planner">',
    `<title>${esc(plan.title)}</title>`,
    '<!-- Gantt Planner report. The plan is the JSON block below. Open this file in Gantt Planner to edit it, or run "node cli.js extract <file>". -->',
    '<script type="application/json" id="gantt-plan">',
    M.toScriptJson(plan),
    '</script>',
    `<style>\n${css}\n</style>`,
    '</head>',
    '<body>',
    '<div id="app"></div>',
    `<script>\n${js}\n</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

module.exports = { buildReport };
