#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const M = require('./src/core/model');
const { buildReport } = require('./src/core/report');
const { fetchProductGo, pushProductGo, readBacklog, applyRankMoves, DEFAULTS } = require('./src/core/jira');

const USAGE = `Gantt Planner CLI

  node cli.js init [-o plan.json]                         write a starter plan JSON
  node cli.js build <plan.json|report.html> [-o out.html] validate and write the interactive HTML report
  node cli.js extract <report.html> [-o plan.json]        print (or write) the plan JSON stored in a report
  node cli.js summary <report.html|plan.json>             print a readable outline with ids, sprints, tasks, issues
  node cli.js validate <report.html|plan.json>            list problems (exit code 1 if the file cannot be used)
  node cli.js sync <report.html|plan.json> [-o out] [--link URL] [--base URL] [--project KEY] [--task-type NAME]
                                                          pull open Product GO goals/epics from Jira (token: JIRA_PAT);
                                                          --link takes the Jira URL, project and board from a board or issue link
  node cli.js push <report.html|plan.json> [--yes] [-o out] [--task-type NAME]
                                                          list the order changes and new items for Product GO; --yes writes them;
                                                          new tasks get the plan's jira.taskType (default Task)
  node cli.js backlog <report.html|plan.json> [--yes] [--board ID]
                                                          list the Jira backlog moves that follow roadmap dates; --yes applies them

Plan format: see FORMAT.md.`;

function readPlan(file) {
  const text = fs.readFileSync(file, 'utf8');
  return M.normalize(/\.html?$/i.test(file) ? M.extractPlan(text) : JSON.parse(text));
}

function printIssues(issues) {
  for (const i of issues) console.error(`${i.level}: [${i.id}] ${i.title}: ${i.message}`);
}

function starter() {
  return {
    title: 'My plan',
    description: '',
    sprint: { start: M.formatDate(M.mondayOf(M.today())), lengthWeeks: 2, count: 6 },
    goals: [{ title: 'First goal', sprints: '1-2', epics: [{ title: 'First epic', sprints: 1, tasks: ['First task'] }] }],
  };
}

async function main(argv) {
  const args = [];
  let out = null;
  const jira = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-o' || argv[i] === '--out') out = argv[++i];
    else if (argv[i] === '--base') jira.baseUrl = argv[++i];
    else if (argv[i] === '--project') jira.projectKey = argv[++i];
    else if (argv[i] === '--board') jira.boardId = Number(argv[++i]);
    else if (argv[i] === '--task-type') jira.taskType = argv[++i];
    else if (argv[i] === '--link') {
      const link = M.parseJiraLink(argv[++i]);
      if (!link) throw new Error('--link needs a Jira link, for example https://host/jira/secure/RapidBoard.jspa?rapidView=1234&projectKey=PROJ');
      Object.assign(jira, link);
    }
    else args.push(argv[i]);
  }
  const [cmd, file] = args;
  const input = () => {
    if (!file) throw new Error(`"${cmd}" needs an input file.\n\n${USAGE}`);
    return readPlan(file);
  };
  switch (cmd) {
    case 'build': {
      const plan = input();
      printIssues(M.validate(plan));
      plan.updated = new Date().toISOString();
      const target = out || (/\.html?$/i.test(file) ? file : `${file.replace(/\.json$/i, '')}.html`);
      fs.writeFileSync(target, buildReport(plan), 'utf8');
      console.log(`Wrote ${path.resolve(target)}`);
      return 0;
    }
    case 'extract': {
      const json = `${JSON.stringify(input(), null, 2)}\n`;
      if (out) { fs.writeFileSync(out, json, 'utf8'); console.log(`Wrote ${path.resolve(out)}`); } else process.stdout.write(json);
      return 0;
    }
    case 'summary':
      console.log(M.summary(input()));
      return 0;
    case 'validate': {
      const issues = M.validate(input());
      printIssues(issues);
      if (!issues.length) console.log('OK');
      return 0;
    }
    case 'sync': {
      const plan = input();
      if (!process.env.JIRA_PAT) throw new Error('Set the JIRA_PAT environment variable to a Jira personal access token.');
      const cfg = Object.assign({}, DEFAULTS, plan.jira, jira);
      const data = await fetchProductGo({ baseUrl: cfg.baseUrl, projectKey: cfg.projectKey, token: process.env.JIRA_PAT, onProgress: m => process.stderr.write(`${m}          \r`) });
      const { plan: next, stats } = M.mergeJira(plan, data);
      if (jira.boardId) next.jira.boardId = jira.boardId;
      if (jira.taskType) next.jira.taskType = jira.taskType;
      next.updated = new Date().toISOString();
      const target = out || file;
      fs.writeFileSync(target, /\.html?$/i.test(target) ? buildReport(next) : `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      console.log(`\nSynced ${stats.goals} goals and ${stats.epics} epics from ${cfg.projectKey}: ${stats.added} new, ${stats.removed} removed. Wrote ${path.resolve(target)}`);
      return 0;
    }
    case 'push': {
      const plan = input();
      if (!process.env.JIRA_PAT) throw new Error('Set the JIRA_PAT environment variable to a Jira personal access token.');
      const cfg = Object.assign({}, DEFAULTS, plan.jira, jira);
      const token = process.env.JIRA_PAT;
      const snap = await fetchProductGo({ baseUrl: cfg.baseUrl, projectKey: cfg.projectKey, token, onProgress: m => process.stderr.write(`${m}          \r`) });
      const { ops, skipped } = M.planPush(plan, snap);
      process.stderr.write('\n');
      for (const op of ops) console.log(`  ${M.pushLabel(op, plan)}`);
      for (const s of skipped) console.log(`  skip ${s.kind} “${s.title}” ${s.reason}`);
      if (!ops.length) { console.log('Product GO already follows the roadmap.'); return 0; }
      if (!args.includes('--yes')) { console.log(`\n${ops.length} change(s). Nothing was written; run again with --yes to push them.`); return 0; }
      const r = await pushProductGo({ baseUrl: cfg.baseUrl, projectKey: cfg.projectKey, token, ops, taskType: cfg.taskType, onProgress: m => process.stderr.write(`${m}          \r`) });
      M.applyPushResult(plan, r.created);
      const target = out || file;
      fs.writeFileSync(target, /\.html?$/i.test(target) ? buildReport(plan) : `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
      for (const e of r.errors) console.log(`  failed: ${M.pushLabel(e.op, plan)}: ${e.message}`);
      console.log(`\nPushed ${r.done} of ${ops.length} change(s). Wrote ${path.resolve(target)}`);
      return r.errors.length ? 1 : 0;
    }
    case 'backlog': {
      const plan = input();
      if (!process.env.JIRA_PAT) throw new Error('Set the JIRA_PAT environment variable to a Jira personal access token.');
      const cfg = Object.assign({}, DEFAULTS, plan.jira, jira);
      const token = process.env.JIRA_PAT;
      const order = M.backlogOrder(plan);
      const now = await readBacklog({ baseUrl: cfg.baseUrl, boardId: cfg.boardId, token, epicKeys: order.epics });
      const epicMoves = M.rankMoves(now.epics, order.epics);
      const taskMoves = M.rankMoves(now.tasks, order.tasks);
      const moves = epicMoves.concat(taskMoves);
      const show = m => `  put ${m.issues.join(', ')} ${m.after ? 'after' : 'before'} ${m.after || m.before}`;
      if (epicMoves.length) console.log(['Epics:', ...epicMoves.map(show)].join('\n'));
      if (taskMoves.length) console.log(['Backlog:', ...taskMoves.map(show)].join('\n'));
      if (!moves.length) { console.log('The backlog already follows the roadmap dates.'); return 0; }
      if (!args.includes('--yes')) { console.log(`\n${moves.length} move(s). Nothing was written; run again with --yes to apply them.`); return 0; }
      const r = await applyRankMoves({ baseUrl: cfg.baseUrl, token, moves });
      for (const e of r.errors) console.log(`  failed: ${e.move.issues.join(', ')}: ${e.message}`);
      console.log(`\nApplied ${r.done} of ${moves.length} move(s).`);
      return r.errors.length ? 1 : 0;
    }
    case 'init': {
      const target = out || 'plan.json';
      if (fs.existsSync(target)) throw new Error(`${target} already exists`);
      fs.writeFileSync(target, `${JSON.stringify(starter(), null, 2)}\n`, 'utf8');
      console.log(`Wrote ${path.resolve(target)}`);
      return 0;
    }
    default:
      console.log(USAGE);
      return cmd && cmd !== 'help' && cmd !== '--help' ? 1 : 0;
  }
}

main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => {
  console.error(`error: ${e.message}`);
  process.exitCode = 1;
});
