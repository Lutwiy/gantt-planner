# Plan format

A plan is one JSON object. The app saves it inside the HTML report in
`<script type="application/json" id="gantt-plan">`, so a report is also the plan file.
`node cli.js extract report.html` prints it; `node cli.js build plan.json` writes the report.

```jsonc
{
  "title": "Platform roadmap H1 2027",
  "description": "Free text. URLs become links in the report.",
  "sprint": {
    "start": "2027-01-04",   // first day of sprint 1, YYYY-MM-DD (default: Monday of this week)
    "lengthWeeks": 2,        // 1..52 (default 2)
    "count": 12,             // number of sprints on the timeline, 1..520 (default 6)
    "firstNumber": 1,        // number shown for the first sprint (default 1)
    "namePrefix": "Sprint"   // shown as "Sprint 1", "Sprint 2", ...
  },
  "sprintNotes": { "11": "Demo to the client" },   // optional text under a sprint, keyed by sprint number
  "markers": [                     // optional special dates, drawn across the whole chart behind the bars
    { "id": "m-1", "title": "Release 1.0", "start": "2027-03-01", "color": "#16a34a", "visible": true },     // a line
    { "id": "m-2", "title": "Holidays", "start": "2027-05-01", "end": "2027-05-09", "color": "#f59e0b" }    // a period
  ],
  "goals": [
    {
      "id": "g-auth",               // optional; generated if missing or duplicated. Keep ids stable.
      "title": "Single sign-on",
      "status": "in-progress",      // planned | in-progress | done | at-risk
      "start": "2027-01-04",        // inclusive
      "end": "2027-02-28",          // inclusive
      "color": "#4f7cff",           // optional, #rrggbb; default from a palette
      "owner": "Identity team",     // optional
      "description": "…",
      "epics": [
        {
          "id": "e-auth-gw",
          "title": "Gateway login flow",
          "status": "done",
          "start": "2027-01-04",
          "end": "2027-01-31",
          "owner": "…",            // optional
          "description": "…",
          "tasks": [
            // status: todo | in-progress | done; start/end are optional (an unscheduled task has none)
            { "id": "t-1", "title": "Login endpoint", "status": "done", "start": "2027-01-04", "end": "2027-01-17",
              "assignee": "Alex", "estimate": "5d", "notes": "…" }
          ]
        }
      ]
    }
  ]
}
```

## Shortcuts accepted on input

The build step and the app turn these into the full form above:

| Input | Becomes |
|---|---|
| `"sprints": 3` | the whole of sprint 3 |
| `"sprints": "3-5"` or `[3, 5]` | from the first day of sprint 3 to the last day of sprint 5 |
| `"startSprint": 3, "endSprint": 5` | the same |
| goal with epics | always the span of its epics |
| goal without dates or epics | the first sprint |
| epic with scheduled tasks | always the whole sprints its scheduled tasks touch |
| epic without dates | the dates of its goal |
| task without dates | unscheduled (no bar on the chart) |
| task with only `start` or only `end` | one day long |
| only `start` or only `end` | one sprint long |
| `"tasks": ["Do X"]` | `{ "title": "Do X", "status": "todo" }` |
| `{ "title": "…", "done": true }` | `"status": "done"` |
| `"status": "In Progress"` | `"in-progress"` |

Sprint numbers are the displayed ones, so with `firstNumber: 41` the first sprint is `41`.
`sprints` wins over `start`/`end` when both are given.

## Rules

- A sprint without a `sprintNotes` entry shows the names of the epics that **end** in that sprint
  (chart order, comma separated). A typed note replaces that text and does not change when epics
  move. Clearing the note brings the epic names back. Empty notes are dropped.

- A marker without `end` is a line at the start of that day. With `end` it is a period: two lines
  with a light fill between them, end day included. `visible: false` hides it from the chart; it
  defaults to `true`. The color defaults to a palette color.

- Goals and epics (not tasks) should be at least one sprint long and sit on sprint boundaries. The app
  enforces this when you drag or pick sprints. Changing the sprint length does not resize
  existing items; they are flagged until you align them (Edit → Align Items to Sprints, or "Align all" in the side panel).
- A goal with epics always spans from its earliest epic start to its latest epic end; its own
  `start`/`end`/`sprints` are recalculated. Only a goal without epics keeps its own dates.
  In the app, stretching or moving an epic past its goal widens the goal. A goal's edges can only be
  dragged inwards, which trims the epics that stick out; an epic left fully outside moves to the
  nearest edge and stays one sprint long. Moving a goal moves its epics.
- Tasks are measured in days, not sprints: a task can be one day long and need not sit on sprint
  boundaries. An epic with scheduled tasks covers the whole sprints those tasks touch; unscheduled
  tasks do not count. Stretching or moving a task past its epic widens the epic, and through it the
  goal. An epic's edges then drag only inwards and trim its tasks; a task left fully outside moves to
  the edge and keeps its length if it fits. Shrinking a goal trims its epics and then their tasks.
  Moving an epic or goal moves its tasks.
- Clicking the row of an unscheduled task puts it on the day you clicked. The task panel has Start and
  End date fields and "Clear dates".
- "Move to the right" (Shift+drag, or the Move to the right button) moves an item and everything below it on the
  chart by the same amount. For a goal or an epic that is whole sprints. For a task it is days: tasks
  below move by those days, and epics below without scheduled tasks move by whole sprints (rounded up).
  Unscheduled tasks are not moved.
- Goal and epic progress is the share of done tasks.
- Extra fields (for example `"link"` or `"jira"`) are kept as they are.
- `updated` is set when the report is saved.

## Jira (Product GO) fields

Set by "Sync with Jira" (`node cli.js sync`), kept as they are otherwise:

```jsonc
"jira": { "baseUrl": "https://jira.example.com/jira", "projectKey": "PROJ", "boardId": 1234, "taskType": "Task", "syncedAt": "…" }  // plan level
"jira": { "goalId": "473" }                                                       // goal from Product GO ("none" = epics without a goal)
"jira": { "key": "PROJ-784", "url": "https://jira.example.com/jira/browse/PROJ-784" }  // epic or task
```

Sync rules:

- Open goals come from the Product GO plugin (`/plugins/servlet/smb/goal`), ordered by their `rank`.
  Open epics are `issuetype = Epic AND statusCategory != Done`. They are grouped by the `goalId` issue
  property and ordered by the `rank` issue property, which is the order on the story map.
- Epics with no open goal go into the goal "Epics without a goal in Product GO" at the end.
- Tasks are all issues linked to those epics (`"Epic Link" in (…)`), closed ones included (shown as
  done). They are ordered like the story map (`ds-smb-no-story-rank` property, then `rank`). Status
  maps to todo / in-progress / done, and the Jira assignee is copied.
- Start and end dates come from Product GO when both are set: for goals the `startDate`/`endDate` of the
  goal, for epics and tasks the `smbPlan` issue property (`{ "startDate": "YYYY-MM-DD", "endDate": "…" }`).
  They are used only for items new to the roadmap; items already on it keep their period. Jira
  fields such as Start Date or Due Date are not used. New items without Product GO dates start at
  their goal's start (the first sprint for a new goal), and new tasks get their epic's period. The usual rules still apply: a goal with
  epics spans its epics, an epic with scheduled tasks covers their sprints.
- Items that already exist (matched by `jira.goalId` / `jira.key`) get the title and status (and,
  for tasks, the assignee) from Jira. Periods, descriptions, colors, estimates, notes and the
  `at-risk` status stay as they are.
- Goals and epics that are closed in Jira, and tasks that are gone, are removed. Items without
  `jira` are kept.

## Checks

`node cli.js validate <file>` and `node cli.js summary <file>` list:

- `warning`: shorter than one sprint, outside the timeline, epic outside its goal
- `info`: not on sprint boundaries, partly outside the timeline

## Sync in ProductGo

"Sync in ProductGo" (`node cli.js push <file>`, `--yes` to write) makes Product GO follow the roadmap order and dates:

- It reads Product GO first and shows every change before writing anything.
- Linked goals, epics and tasks are reordered by swapping the ranks they already have, so Jira items
  that are not on the roadmap keep their place and are never written.
- An epic under another goal on the roadmap gets that goal (the `goalId` issue property; the
  "Epics without a goal" group means no goal). A task under another epic moves to it (Epic Link).
- Goals, epics and tasks without a Jira link are created in their roadmap position with their title
  and description (a task's notes become its description). New tasks get the issue type in
  `jira.taskType` (default `Task`; set it in Jira Settings or with `--task-type`). It must be a
  type of the project; otherwise those tasks fail with the list of types the project has. The new goal id or issue key is written
  back into the plan's `jira` field, so save the report afterwards.
- Start and end dates follow the roadmap: a goal's `startDate`/`endDate`, and the `smbPlan` property of
  epics and tasks. Only items whose dates differ are written; new items get their roadmap dates. A
  linked task without dates on the roadmap has its Product GO dates cleared.
- Titles, statuses, assignees and descriptions of existing items are not changed.
- Linked items that Jira no longer has open are skipped, together with what is under them.
- Ranks: goals use the goal's `rank`, epics the `rank` issue property, tasks the
  `ds-smb-no-story-rank` issue property (the story map without swimlanes). New tasks get all
  three story rank properties, as Product GO does when it creates one.

## Sync Order in Backlog (Jira rank)

"Sync Order in Backlog" (`node cli.js backlog <file>`, `--yes` to apply) sorts the Jira agile board backlog
(`jira.boardId`, required) and the epic list by the roadmap:

- Linked tasks and epics are ordered by start date, then end date, then roadmap order; undated ones
  come last. This is the same order "Order by dates" uses.
- Only issues that are both on the roadmap and in the board backlog move, so issues in open or
  future sprints and issues that are not on the roadmap stay put. Items that are already in order
  relative to each other are not moved (the longest run in order is kept).
- Moves use the agile rank API (`PUT /rest/agile/1.0/issue/rank`, at most 50 issues per call), so
  only the Jira Rank field changes. Product GO's own order is set by "Sync in ProductGo".
