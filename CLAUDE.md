# Gantt Planner: notes for agents

The user asks for plans and reports made with this tool. Work with the JSON and the CLI.
Do not edit report HTML by hand.

## Making or changing a report

1. Get the plan as JSON:
   - new: write `plan.json` (format in FORMAT.md; use `"sprints": "3-5"` instead of dates)
   - existing report: `node cli.js extract <report.html> -o plan.json`
2. Edit the JSON. Keep existing `id`s so the user's links (`report.html#g-auth`) keep working.
3. `node cli.js build plan.json -o <report.html>` writes the report and prints warnings.
4. `node cli.js summary <report.html>` gives a compact outline to check the result and report back.
5. For a plan from Jira, `node cli.js sync <report.html>` pulls open Product GO goals and epics
   (needs `JIRA_PAT`; never print or log it). New items get their Product GO start/end dates;
   items already on the roadmap keep their periods. See FORMAT.md.
6. `node cli.js push <report.html>` lists what "Sync in ProductGo" would change in Product GO (order, goal and
   epic links, start/end dates, new items) without writing anything. Only add `--yes` when the user asked for that exact
   push in the conversation: it writes to Jira.
   `node cli.js backlog <report.html>` lists the Jira backlog and epic rank moves that "Sync Order in Backlog"
   would make; the same rule applies to its `--yes`.
7. The user opens the report in a browser, or in the app (`npm start -- <report.html>`) to edit.

## Code map

- `src/core/model.js` holds dates, the sprint timeline, normalize (input shortcuts), validate,
  progress and summary. It is a UMD module used by node and the browser.
- `src/core/report.js` builds the HTML report by inlining model.js, gantt.js and viewer.js.
  Those files must not contain the literal `</script` or `<!--`.
- `src/core/jira.js` fetches Product GO data (node only). `mergeJira` in model.js merges it into a plan.
- `src/ui/gantt.js` and `gantt.css` hold the chart renderer shared by the editor and the report.
- `src/app/` is the editor renderer. `main.js` and `preload.js` handle Electron file I/O.
- `src/viewer/` is the read-only report UI.
- `test/` runs with `npm test` (node:test, no dependencies).
