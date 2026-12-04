# Dr. ZImpasta

Build course-scheduling configurations, generate schedules, and review or export them.
All scheduling logic comes from the
[course-constraint-scheduler](https://github.com/mucsci/scheduler) library (PyPI
`course-constraint-scheduler`, import name `scheduler`). This repo adds an interactive
shell (Sprint 1) and a graphical interface (Sprint 2) on top of it.

## Setup

You need [uv](https://docs.astral.sh/uv/) for Python and, for the GUI,
[Node.js](https://nodejs.org/) 24 LTS (22.22 or newer works) with the npm that comes with
it (npm 10 or 11). Nothing else needs to be installed globally.

```bash
brew install uv node@24        # macOS; or see the uv and Node.js sites
uv sync                        # Python 3.12, the scheduler library, and dev tools
cd frontend && npm ci && npm run build && cd ..    # the GUI's dependencies and build
```

`uv sync` creates `.venv` (uv downloads Python if needed); prefix Python commands with
`uv run` instead of activating it. `npm ci` installs exactly what `frontend/package-lock.json`
pins, and `npm run build` writes the GUI into `src/zimpasta/web/`, where the Python server
finds it. Run the build again after pulling GUI changes. `frontend/.nvmrc` names the Node
version for `nvm use`.

Secrets go in a `.env` file at the repository root, which is gitignored and read when the
GUI starts: `DATABASE_URL` (the Neon connection string, for accounts) and `OPENAI_API_KEY`
(for the AI assistant). The app works without either; only those features are then off.

## The GUI

```bash
uv run zimpasta --gui                       # opens http://127.0.0.1:8000 in your browser
uv run zimpasta --gui examples/sample_config.json   # ... with a configuration open
```

The GUI is a React app (JavaScript, built with Vite) served by the same Python process as
its API, on your computer only (`127.0.0.1`). `--port N` picks the port (otherwise the first
free one from 8000), and `--no-browser` skips opening a browser. Stop it with Ctrl+C. The
configuration and schedules live in that process, so closing the browser tab loses nothing;
stopping the server ends the session, so save first.

The three modes are the tabs at the top: **01 Configuration Editor**, **02 Schedule
Generator**, and **03 Schedule Viewer**. The active tab is underlined and its number
highlighted, and you can switch at any time without losing applied work. The pill at the
top right always shows the configuration's state: *No configuration loaded*, *Incomplete*,
*Unsaved changes (n)*, or *Valid · saved*. A dot on the Generator tab means schedules are
being generated. If the server stops, a banner says so and the page reconnects by itself
once it is back.

**Files.** Configurations and schedules are opened with your browser's file picker and saved
with its save dialog. The server never reads or writes files by itself. In Chrome and Edge,
saving shows the system *Save As* dialog, which asks before replacing an existing file. Other
browsers download the file instead and never overwrite: a second download of `out.json`
becomes `out (1).json`. The editor also asks before *New* or *Load* would discard unsaved
changes, and before leaving a form with changes that haven't been applied.

**Working on the GUI.** `npm run dev` in `frontend/` starts the API (on port 8765) and the
Vite dev server together; open http://localhost:5173, which reloads as you edit.
[docs/gui.md](docs/gui.md) explains how the View is organized and how to add to it.

**The hosted version.** https://dr-zimpasta.pages.dev runs the same GUI with Python in
your browser: no install, one session per tab, at most 5 schedules per run, and slower
solving. Each pull request into `develop` gets its own preview there.
[docs/cloudflare-pages.md](docs/cloudflare-pages.md) explains how it works.

### Configuration Editor

![The Configuration Editor](docs/screenshots/configuration-editor.png)

- **New** opens a starter configuration (`frontend/public/new_config.json`). **Load JSON…**
  opens a file; if it can't be read, isn't JSON, or the library rejects it, the problems are
  shown and the current configuration stays. With unsaved changes, both list them and ask
  before discarding.
- **Add** with a row's **+ Add …** tile; **edit** by clicking a card; **delete** with
  **Delete** in its form (see [Deleting referenced items](#deleting-referenced-items)). A
  class pattern's switch enables or disables it.
- **Time slots:** click a weekday to edit its blocks. **Advanced timing options…** edits
  *Max time gap* and *Min overlap*, shown in the card's header.
- **Global settings:** the generation limit applies on Enter or leaving the field; each
  optimizer flag applies when clicked.
- A rejected change keeps the form open with each problem in red under its field. Closing a
  form with edits, or switching modes, asks first.
- **Validate** checks the whole configuration. **Save JSON…** saves only a valid one.

### Schedule Viewer

![The Schedule Viewer showing schedule 1 of 3 by room and lab, as a weekly timetable](docs/screenshots/schedule-viewer.png)

Schedules appear here one by one as the Generator finds them, so you can look at
schedule 1 while the rest are still being solved, or after **Load JSON…**. The
header shows how many there are (*3 schedules*).

- **Move between schedules** with **‹** and **›** (they wrap around), or pick one from the
  *Schedule N* list; *of N* shows the total. The card you selected stays selected as you
  page.
- **Group by** switches between **Room & lab** and **Faculty**. *Room & lab* has a card for
  every room and lab, plus *Online* for online meetings. A lab meeting is shown under its
  lab, and also under the section's room when that room stays reserved during the lab.
  *Faculty* has a card for each faculty member, and each meeting shows where it meets.
- **Show as** switches the selected card between a **Timetable** (Monday to Friday,
  08:00–20:00, lab meetings marked *Lab*) and a **Table** of course, section, type,
  faculty, room or lab, day, and time.
- **Load JSON…** opens a file in the [schedule JSON format](#schedule-json-format). It
  replaces the current schedules only if the whole file is valid. Otherwise every problem
  is listed with where it is in the file (for example *Schedule 1 · section 2 · meeting 1 ·
  day*), and the current schedules stay.
- **Export…** saves *This schedule* or *All schedules* as JSON or CSV. Saving works as
  described under **Files** above, and a message confirms the file name. JSON exports load
  back with **Load JSON…**; CSV is the same format the shell writes.
- **Export PDF…** makes a PDF of one schedule, generated or loaded, that looks like the
  timetable on screen, without generating again. Choose the *Schedule* (the one on screen is preselected), *Group by*
  **Room / Lab** or **Faculty**, the *Export scope* (all rooms and labs, all faculty
  members, or one room, lab, or faculty member from that schedule), and the *Paper* (US
  Letter by default, or A4). The *Review* box shows what will be exported and the file
  name (`schedule_1_room_lab.pdf`, `schedule_1_faculty.pdf`, `schedule_1_room_roddy_140.pdf`,
  `schedule_1_lab_linux.pdf`, `schedule_1_faculty_hardy.pdf`); **Export PDF** saves it as
  described under **Files** above. See [Schedule PDFs](#schedule-pdfs).
- **Clear results…** removes every generated and loaded schedule after you confirm. The
  configuration is not affected.

#### Schedule PDFs

A PDF looks like the viewer's **Timetable**: one landscape page per room, lab, or faculty
member, with Monday–Friday across the top, 08:00–20:00 down the side, and a block for each
meeting in the website's colors (light blue for a lecture, light green for a lab meeting).
Each block says what it says on screen: the course and section, the days and time
(*MWF · 08:00–08:50*), and the room and instructor. Meetings at the same time sit side by
side. Above the grid are the name with its *Room*, *Lab*, or *Faculty* badge, its section
and meeting counts, and the Lecture / Lab meeting legend; a small line at the top of every
page names the schedule, the grouping, the scope, and when the PDF was made, and *Page N of
M* is at the bottom.

- **By room and lab:** rooms first, then labs, each by name; a room and a lab with the
  same name get separate pages. A lab meeting is on its lab's page, and also on the
  section's room's page (as a green block naming the lab) when that room stays reserved
  for it. Online meetings and meetings without a room are not in a room or lab, so a note
  on the first page counts them; the faculty PDF shows them.
- **By faculty:** faculty by name. A block for an online meeting says *Online*; a meeting
  with no room shows only the instructor, as on screen.
- **Meetings the grid can't show** (no weekday or time) are listed under the timetable in
  the viewer's Table columns, or on the next page when they don't fit, so every meeting is
  in the PDF. As on screen, a meeting that runs past 20:00 is cut off at the bottom of
  the grid; its block still gives its real times.
- **Printing:** US Letter by default, or A4, landscape, 0.5 in margins. A name too long
  for its block wraps when the block has room and otherwise ends in *…*, as on screen; a
  long faculty name is printed whole at the top of its page.
- **Safeguards:** exporting only reads the schedules. A schedule with nothing to export, a
  missing choice, or a failure is explained in the dialog, and the schedules stay as they
  were. The PDF is made in the browser, so where it is saved is the browser's choice (see
  **Files**).

If the schedules can't be read from the server, the page says so and offers **Retry**.
Nothing is deleted.

## The AI assistant

The GUI's chat turns requests like "Add a room called Roddy 140 with 40 seats", "Delete Dr.
Jones", "Is the configuration valid?", "Save it", or "Generate 3 schedules" into the app's
own actions. It works through defined tools that call the same Controller and Model code
as the buttons, so the scheduler library validates every change:

- A combined edit is applied completely or not at all, and a rejected one leaves the last
  valid configuration.
- Deletes and discarding unsaved changes wait for **Confirm**.
- Saving finishes with the usual Save As dialog.
- The chat says whether a change is only applied or also saved, and reports each action's
  real outcome.

It needs an OpenAI API key in the environment when the app starts:

```bash
export OPENAI_API_KEY=...          # Windows PowerShell: $env:OPENAI_API_KEY = "..."
uv run zimpasta --gui
```

The model is `gpt-6-luna` unless `ZIMPASTA_AI_MODEL` names another. Without a key, the
chat says how to set one, and everything else works as usual. The key stays in the Python
process: it is never sent to the browser, committed, or logged. The chat's transcript is
kept by the app, so it is the same on every page until you clear it.
[docs/assistant.md](docs/assistant.md) lists the tools, how failures are handled, and the
API the chat panel uses.

## Accounts and saved states

Users can sign up, log in, and keep several **states**, each one configuration with its
schedules (for example "Biology" and "Computer Science"), and switch between them:

- The open state is saved to the account automatically after every change, whether it
  came from the editor, the generator, the viewer, or the AI assistant.
- Logging out and back in, or restarting the app, brings everything back. Logging in
  reopens the state that was open last.

Accounts live in a PostgreSQL database (Neon) named by `DATABASE_URL` in `.env`. Passwords
are stored only as salted scrypt hashes, and one user can never reach another's states.
[docs/accounts.md](docs/accounts.md) has the setup, the feature's acceptance criteria and
size, the API, and its limitations.

It needs a Database URL API key in the environment when the app starts:

```bash
export DATABASE_URL=...          # Windows PowerShell: $env:DATABASE_URL = "..."
uv run zimpasta --gui
```

## The shell

```bash
uv run zimpasta
```

The shell is a REPL with a command prompt. A complete command runs immediately:

```
> load examples/sample_config.json
> delete course "CMSC 476"
> run schedule --limit 5 --optimize yes --format csv --output out
```

A bare verb, or a command missing required parts, starts that command's interactive
prompts for whatever is missing, shows the command it constructed, and runs it:

```
> run
Config file to use [none]: examples/sample_config.json
Maximum number of schedules [100]: 5
...
Running: run schedule --config examples/sample_config.json --limit 5 --optimize yes --format csv --output out
```

`help` lists every command with its usage, `help <verb>` shows one, and `quit` leaves.
Identifiers with spaces are quoted shell-style (`"CS 101"`). Backslashes are ordinary
characters, so Windows paths need no quoting or escaping.
`examples/sample_config.json` is the scheduler library's own department example (17 course
sections, 9 faculty). Its limit is 100, so give `run` a small limit the first time; each
schedule takes a second or two.

A typical session: `load` a configuration, `print` it, edit it with `add`, `modify`, and
`delete`, `save` it, `run schedule` to generate and export, then `display` the exported
file. `display` looks for `.csv` and `.json` files in the directory the shell
was started from, so export there.

## Commands

| Command | Purpose |
| --- | --- |
| `load <path>` | Load and validate a configuration file (bare `load` asks until a file loads) |
| `save <path>` | Save the loaded configuration as JSON (bare `save` offers the loaded file's path) |
| `print` | Show the loaded configuration in readable form |
| `add <course\|room\|lab\|faculty> <id>` | Adds an item to the config file |
| `modify <course\|room\|lab\|faculty> <id> <id_value> <key> <value>` | Modifies an item in the config file, that is uniquely identifiable by the id & id_value, with the key & value inputs |
| `delete <course\|room\|lab\|faculty> <id> [--section N]` | Remove an item after a yes/no confirmation and strip references to it. `--section` picks between entries that share a name, such as two sections of one course. Bare `delete` offers menus |
| `run schedule [--config PATH] --limit N --optimize yes\|no --format csv\|json --output FILE [--overwrite]` | Generate schedules and export them (bare `run` asks for each value) |
| `schedules summary` / `show <n>` / `export <n>\|all --format F --output FILE [--overwrite]` / `clear` | Work with the schedules generated in this session |
| `display` | List the `.csv` and `.json` schedule files in the current directory and show the chosen one as tables |
| `help [<command>]`, `quit`, `exit` | Shell |

Options are `--name value` (or `--name=value`); flags like `--overwrite` take no value.
Verbs, nouns, and choice values are case-insensitive.

## Check before you push

CI runs these on Linux, macOS, and Windows:

```bash
uv run ruff format --check .
uv run ruff check .
uv run ty check
uv run pytest
```

and these for the GUI:

```bash
cd frontend
npm run lint
npm test
npm run build
npm run build:browser
npm run test:browser
```

`npm test` in `frontend/` runs the PDF export's tests (`tests/test_schedule_pdf_export.js`),
which draw real PDFs and read them back. `tests/test_pdf_export_gui.py` exports PDFs
through the dialog in a browser, as part of `uv run pytest`; it needs `npm run build` first.

`uv run ruff format .` fixes Python formatting in place. `uv run pytest` is the whole test
suite: the Model, the Controller (including every API route), and the shell. It never calls
OpenAI: the AI assistant's tests use a scripted fake. The browser tests in
`tests/test_config_editor.py` need the GUI built (`npm run build`) and are skipped until it
is; each starts its own server on a free port. For the Model's coverage on its own, run
`uv run pytest --cov` and then `uv run coverage report --include="*/zimpasta/model/*"`.
`npm test` runs the frontend's unit tests (the editor's undo history).
`npm run test:browser` runs the browser version's Python in Node; its first run downloads
about 15 MB. The one live OpenAI test runs only on request, with `uv run pytest -m live`
and `OPENAI_API_KEY` set.

## Architecture (MVC)

The GUI uses Model-View-Controller. The Model and Controller are Python; the View is the
React GUI, which talks to the Controller over a local JSON API. The Sprint 1 shell is
separate: its commands keep the configuration as a `CombinedConfig` on `Session`
(`session.py`) rather than going through `ConfigWorkspace`, and share only schedule
generation (`generate.py`) and schedule formatting (`schedule_format.py`) with the GUI.

| Part | Where | Responsibility |
| --- | --- | --- |
| Model | `src/zimpasta/model/` | The configuration being edited, validated by the library; schedule generation; the schedules available to the viewer. No HTTP, no rendering. |
| Controller | `src/zimpasta/controller/` | One `AppController` method per user action, coordinating the Model; the `/api` routes that expose them; error responses; local-only security. |
| View | `frontend/src/` | React pages, forms, tables, dialogs, navigation, and messages. Form drafts live here until the user applies them; everything else goes through the API. |

A user action flows View → `frontend/src/api/client.js` → `/api` route → one
`AppController` method → the Model, and the result flows back the same way. The
Configuration Editor's actions are in `frontend/src/state/eventHandlers.js`, which calls
`client.js` like everything else. Components never validate scheduler data or run workflows
themselves; the library validates in the Model, and
multi-step workflows (load with unsaved changes, generate then publish results to the viewer,
delete with cascades) live in the Controller, where pytest covers them. The API is documented
in [docs/web-api.md](docs/web-api.md); the View in [docs/gui.md](docs/gui.md).

### Editing rules

- **Every change is validated whole.** An edit builds the changed configuration, the
  library validates all of it, and it is kept only if the library accepts it. A rejected
  edit changes nothing and comes back with the library's messages, each located at the
  area, item, and field it concerns. A valid configuration therefore never becomes
  invalid.
- **Drafts stay in the view.** Forms edit a copy; *Cancel* throws the copy away and the
  Model never sees it. Schedule generation always uses the last applied configuration.
- **New starts from a template.** *New* loads `frontend/public/new_config.json`, a valid
  configuration with one room, two labs, one course, and one faculty member.
- **Unsaved changes are protected.** Each applied edit is listed until the configuration
  is saved. *New* and *Load* show that list and ask before discarding it.
- **Renames carry references.** Renaming a room, lab, faculty member, or course updates
  every reference to it.

### Deleting referenced items

Rooms and labs are named in courses' room and lab options and in faculty preferences;
faculty members in courses' faculty candidates; courses in other courses' conflicts and in
faculty course preferences. Deleting an item first shows its impact:

- **Blocked** if the item is a section's *only* room, lab, or faculty option, because the
  section would no longer be what it was. The sections are listed so they can be edited.
- **Removed with it** are all other references: an option among several, a preference, a
  conflict. They are listed before the delete is confirmed.
- A course id names all its sections, so references to a course are only removed with its
  last section.

If the library would still reject the result (for example, deleting the last course, or a
class pattern some course needs), the delete is refused with its reasons. Nothing is
changed unless the whole delete succeeds.

### Schedule JSON format

Schedules are exported and imported in the scheduler library's `JSONWriter` format: a list
of schedules, each a list of course assignments.

```json
[[{"course": "CS 102.01", "faculty": "Dr. Jones", "room": "Room 101", "lab": "Lab 101",
   "times": [{"day": 1, "start": 900, "duration": 75, "delivery": "in_person"},
             {"day": 3, "start": 900, "duration": 75, "delivery": "in_person"}],
   "lab_index": 1, "reserve_room_during_lab": true}]]
```

- `day` is 1 (Monday) to 5 (Friday); `start` is minutes after midnight; `duration` is
  minutes; `delivery` is `in_person` or `online`.
- `room`, `lab`, and `lab_index` appear only when assigned; `lab_index` marks which of
  `times` is the lab meeting.
- Import accepts a list of schedules or a single schedule (one list of assignments).
  Export always writes a list of schedules, even for one schedule, so exports load back.
- Files written by the library's own `scheduler` command, by the Sprint 1 shell's
  `schedules export`, and by this GUI are interchangeable (course-constraint-scheduler 3.x).

## Design patterns

The application uses these design patterns in working code. The first five were in place
by the end of Sprint 3 (MVC is described above). Those added in Sprint 4 are marked, and
described under *Added in Sprint 4*.

| Pattern | Counted in | Problem it solves | Where |
| --- | --- | --- | --- |
| Model-View-Controller | Sprint 3 | Keep scheduler rules out of the interfaces, so the GUI, the shell, and the AI assistant share one source of truth | `src/zimpasta/model/`, `src/zimpasta/controller/`, `frontend/` |
| Command | Sprint 3 | Run many different user actions through one path that parses, checks, runs, and reports them | `src/zimpasta/command.py`, `src/zimpasta/commands/`, `src/zimpasta/controller/assistant/tools.py` |
| Strategy | Sprint 3 | Run schedule generation in the background on the server (threads) and in the browser (no threads) with the same job | `src/zimpasta/model/generation_job.py` |
| Adapter | Sprint 3 | Use OpenAI through one small interface the app owns, instead of depending on the SDK everywhere | `src/zimpasta/controller/assistant/client.py` |
| Memento | Sprint 3 | Undo and redo edits in the Configuration Editor by restoring earlier snapshots of the configuration | `frontend/src/state/configEditorMemento.js`, `frontend/src/state/eventHandlers.js` |
| Observer | Sprint 4 | Save the open state after every change, however it was made, without the code making changes knowing about accounts | `src/zimpasta/model/observable.py`, `model/workspace.py`, `model/schedules.py`, `model/accounts/service.py` |
| Repository | Sprint 4 | Keep users and saved states behind an interface, so the same account logic runs on Neon and on SQLite in tests | `src/zimpasta/model/accounts/records.py`, `model/accounts/sql_store.py` |

### Model-View-Controller

**Problem.** The scheduler library must stay the only judge of what a valid configuration
is. Three interfaces (the GUI, the shell, the AI assistant) change the same configuration,
and none of them should repeat its rules.

**Participants.**
- **Model** (`src/zimpasta/model/`): `ConfigWorkspace` holds the configuration and applies
  each edit only if the library accepts the whole result. `GenerationJob` runs the solver.
  `ScheduleSet` holds the schedules the viewer shows.
- **Controller** (`src/zimpasta/controller/`): `AppController` has one method per user
  action and coordinates the Model. `routes.py` exposes those methods as `/api`.
- **View** (`frontend/src/`): React pages that display state and collect input, and call
  the Controller only through `api/client.js`.

**How they interact.** A click becomes an `api.*` call, the call reaches one `AppController`
method, the method asks the Model, and the result travels back as JSON for the View to
show. The shell and the AI assistant drive the same Model, so a change made in any
interface obeys the same rules.

**Why it fits.** The Model knows nothing about HTTP or rendering, and the View never
validates scheduler data. Each part can change without the others, and the Model and
Controller are tested with pytest without a browser.

### Command

**Problem.** The shell has many actions (load, save, add, modify, delete, run, export,
...) that must each be parsed, completed interactively when arguments are missing, and run
the same way. The AI assistant has the same problem: the model asks for an action by name
with JSON arguments, which must be checked before anything runs.

**Participants.**
- **Command:** `CommandSpec` in `src/zimpasta/command.py` packages one action: its verb and
  noun, its arguments, its `handler`, and its interactive `builder`. In the assistant, each
  `Tool` in `controller/assistant/tools.py` packages a name, a pydantic argument model, and
  a handler.
- **Concrete commands:** the `SPECS` in each module of `src/zimpasta/commands/`, and the
  eight tools in `TOOLS` (`edit_configuration`, `save_configuration`,
  `generate_schedules`, ...).
- **Invoker:** `evaluate()` in `command.py` resolves a typed line through the `Registry`,
  parses it into an `Invocation`, asks the builder for anything missing, then calls the
  handler. `ToolRegistry.dispatch()` checks a tool call's arguments against its model, runs
  the handler, and always returns a `ToolResult`.
- **Receivers:** the `Session` and the Model for the shell; `AppController` for the tools.

**How they interact.** The REPL and command-line mode both build an invocation and hand it
to `evaluate()`. The assistant hands each tool call from OpenAI to `dispatch()`. Neither
caller knows what a command does; it only knows how to invoke one.

**Why it fits.** Each request is an object that carries its own arguments and knows its
receiver, and one invoker runs any of them. Adding a command means adding a spec or a tool;
the shell loop and the chat loop don't change. Covered by `tests/test_command.py` and
`tests/controller/assistant/test_tools.py`.

### Strategy

**Problem.** Generating schedules can take minutes, so it runs in the background while the
GUI keeps answering requests. On the server that means a worker thread. The hosted browser
version runs Python in Pyodide, which can't start threads, so the same job has to run on
the event loop instead.

**Participants.**
- **Context:** `GenerationJob` in `src/zimpasta/model/generation_job.py`. It owns the run:
  checking the settings, progress, cancel, and turning the outcome into a status.
- **Strategy interface:** a runner with `start(work)` and `wait(timeout)`.
- **Concrete strategies:** `ThreadRunner` runs the work on a daemon thread. `EventLoopRunner`
  runs it as an asyncio task that pauses between schedules, so other requests are answered
  in between.
- **Chosen by:** `AppController` uses `ThreadRunner` by default (`zimpasta --gui` and the
  shell); `create_browser_app()` in `src/zimpasta/browser.py` passes `EventLoopRunner`.

**How they interact.** `GenerationJob.start()` builds the run as a step-by-step generator
(one schedule per step, from `generation_steps()`) and gives it to its runner, which
decides how and when the steps execute.

**Why it fits.** The job's behavior is identical in both versions; only the interchangeable
way of executing it differs, and it is chosen when the job is created. Covered by
`tests/model/test_generation_job.py`, including runs and cancellation with each runner.

### Adapter

**Problem.** The AI assistant needs a language model, but the OpenAI SDK has its own
request format, response objects, and exception classes. Tests must run without the
network, and the rest of the app shouldn't depend on OpenAI's API.

**Participants.**
- **Target:** `AIClient` in `src/zimpasta/controller/assistant/client.py`, a small
  interface: `respond(instructions, input, tools, previous_id)` returns an `AIReply` (text
  and `ToolCall`s) or raises `AIError`.
- **Adaptee:** the OpenAI SDK's Responses API (`openai.OpenAI().responses.create`).
- **Adapter:** `OpenAIClient` translates a request into the SDK's arguments, the SDK's
  response into an `AIReply`, and its exceptions (bad key, rate limit, timeout, unknown
  model, ...) into an `AIError` with a message the user can act on.
- **Client:** `Assistant` in `controller/assistant/session.py`, which only knows `AIClient`.

**How they interact.** `Assistant` calls `respond()` for each round of a chat message. In
the app that is an `OpenAIClient`; in tests it is `FakeAIClient` (`tests/helpers.py`),
which plays back scripted replies through the same interface.

**Why it fits.** The adapter converts one interface into the one the client expects,
without changing either side. It is the only code that imports `openai`, so swapping the
provider or the model touches one file. Covered by
`tests/controller/assistant/test_openai_client.py` (the adapter against a stand-in SDK)
and `test_session.py` (the client against the fake).

### Memento

**Problem.** The Configuration Editor needs **Undo** and **Redo**: going back to the
configuration as it was before an edit, and forward again. That needs snapshots of the
configuration that can be kept and restored later, without the code that stores them
depending on what is inside.

**Participants** (`frontend/src/state/configEditorMemento.js`).
- **Originator:** `ConfigFileOriginator` holds the current configuration document. It makes
  a snapshot of it with `storeFile()` and returns to one with `restore(memento)`.
- **Memento:** `ConfigFileMemento` is one snapshot: a deep copy (`structuredClone`) of the
  document, so later edits can't change it.
- **Caretaker:** `ConfigFileHistory` keeps two stacks of mementos, one for undo and one for
  redo, and never reads or changes their contents.

**How they interact** (`frontend/src/state/eventHandlers.js`, used by the buttons in
`modes/editor/ConfigEditor.jsx`).
1. When an editor dialog saves an edit, `recordUndoStep()` first gives the current document to
   the originator and pushes its `storeFile()` memento onto the undo stack.
2. **Undo** pops a memento from the undo stack and saves the current document onto the redo
   stack the same way. The originator then restores the memento, and the restored document
   is loaded through the API, so the scheduler library validates it again. **Redo** does
   the reverse.
3. The buttons are disabled when their stack has nothing to restore.

**Why it fits.** Only the originator creates and reads snapshots, and the caretaker stores
them as opaque objects. The editor gets undo and redo without exposing how the
configuration is stored, and a restored state is always one the library accepted before.

### Added in Sprint 4

#### Observer

**Problem.** A logged-in user's open state must be saved after every change. Changes come
from many places: editor forms, the AI assistant's tools, the shell, schedule imports, and
finished generation runs. Calling "save" from each of them would couple all of that code
to accounts and miss any new path.

**Participants.**
- **Subject:** `Subject` in `src/zimpasta/model/observable.py` keeps a list of observers.
  `subscribe()` adds one (and returns a function that removes it), and `_notify()` calls
  them after a change, logging and ignoring an observer's failure.
- **Concrete subjects:** `ConfigWorkspace` (`model/workspace.py`) notifies after each
  committed edit, new or loaded configuration, and save. Edits inside a `transaction()`
  notify once, only if it succeeds. `ScheduleSet` (`model/schedules.py`) notifies after a
  finished run, an import, or clearing, but not while a run's schedules are still arriving.
- **Observer:** `AccountService._autosave` (`model/accounts/service.py`) saves the open
  state through the account store.

**How they interact.** `AccountService` subscribes to both subjects when it is created.
After any change, the subject calls it, and it records the workspace and schedule set and
saves them. If the database is unreachable, the change still stands, and the failure
shows in the account status.

**Why it fits.** The subjects know only that someone is listening, not who; the service
reacts to changes it didn't make. Covered by `tests/model/test_observable.py` and
`tests/model/accounts/test_service.py`.

#### Repository

**Problem.** Account logic (logging in, switching, autosave) needs users and saved states,
but shouldn't depend on SQL or on Neon. Tests must run without a network database.

**Participants.**
- **Repository interface:** `AccountStore` in `model/accounts/records.py`. It has methods
  by meaning (`create_user`, `find_user`, `list_states`, `save_state`, ...), each scoped to
  the owner's user id, and returns plain records (`User`, `StateSummary`, `SavedState`).
- **Concrete repository:** `SqlAccountStore` in `model/accounts/sql_store.py` on
  SQLAlchemy Core. It maps rows to records and database errors to `StorageFailed`, and
  runs on PostgreSQL (Neon) or SQLite.
- **Client:** `AccountService`, which only knows `AccountStore`.

**How they interact.** The app creates the store from `DATABASE_URL`
(`store_from_environment()`), and tests pass an in-memory SQLite store. The service calls
the repository, never the database.

**Why it fits.** Data access is behind a collection-like interface in the domain's own
terms, so storage can change (another database, or a fake) without touching account
logic. Covered by `tests/model/accounts/test_sql_store.py`, plus a live test against Neon
(`uv run pytest -m live`).

## Technical debt reduction (Sprint 4)

### 1. The shell's `modify` command was complex and effectively untested

**Problem.** `src/zimpasta/commands/modify.py` handled each kind of item in three
near-identical branches, had unreachable `return`s after `raise`, wrote the file in three
copied blocks, and declared `-> dict` on functions that returned a room, a tuple, or a flag.
`tests/test_modify.py` only asserted `!= []`, which every result passes, and covered 68%.

**Why it mattered.** Nobody could change the command safely: the tests could not fail, so a
broken refactor would have gone unnoticed, and the copied branches had to be kept in step by
hand.

**Change.** First, 29 tests that pin today's behavior exactly: console output, the
configuration in memory, and the file written, including known bugs (each marked `Bug:`).
Then `modify_handler` became one `UPDATERS` lookup, the update functions return `bool`, and
one `_write` helper replaced the three copies.

**Evidence.** The same 28 pinning tests passed on the old code and on the new code (the 29th
checks the new `bool` returns). Coverage of `modify.py` rose from 68% to 91%.

### 2. The GUI and the AI assistant did the same edits through different code

**Problem.** The AI tools (`controller/assistant/tools.py`, `prompt.py`, `session.py`)
reached into `app.workspace` and `app.schedules` directly, while the GUI's routes went
through `AppController`. Adding a room from the chat and from the editor ran different code.

**Why it mattered.** A fix or a new rule added to one path (logging, locking, undo) silently
missed the other, which is the duplication §6.2 rules out.

**Change.** The tools now edit with the same `AppController` methods the GUI's routes use
(`add_item`, `replace_item`, `delete_item`, `update_time_slots`, `update_settings`), and
read through `configuration_state()`, `transaction()`, and `schedule_count()`. The assistant
package no longer touches the Model directly.

**Evidence.** The assistant's 90 tests, including three added first to pin untested paths
(listing a non-course area, describing an empty area, a delete mixed with other changes),
passed before and after. The extra work per AI edit is about 0.4 ms against 66 ms of library
validation.

### 3. The data the backend sends the frontend had no tests

**Problem.** The frontend reads the API's replies as plain JavaScript objects. Renaming a
field in Python, or an error code such as `unsaved_changes`, would break the GUI silently.

**Why it mattered.** Nothing connected the two sides, so the GUI could break without any
test failing.

**Change.** `tests/controller/test_api_shapes.py` (18 tests) pins the exact field names of
every reply the GUI reads (state, configuration, options, delete impact, schedule views,
chat entries), the error shape and the codes the GUI branches on, the download headers
`client.js` parses, and the chat tool names the chat panel uses. Each shape names the
frontend files that read it. See [docs/web-api.md](docs/web-api.md).

**Evidence.** Renaming any one of three fields (`day_number`, an issue's `field`,
`last_entry`) made the tests fail with a message naming the missing and unexpected field.

### 4. Repeated application behavior in the shell and the Model

**Problem.** The same logic was written several times:
- `commands/delete.py` had four near-identical `_remove_room`/`_lab`/`_course`/`_faculty`
  functions, and `commands/add.py` an `if/elif` chain per kind.
- `load` and `run schedule --config` each had their own file loader.
- `run schedule` and `schedules export` repeated their format and output-file prompts and
  options.
- `print_config` was the longest function in the repository (99 lines), repeating the same
  heading and "list or None" code for every section.
- The HH:MM formatter and weekday names existed in both `model/schedules.py` and
  `commands/display_schedules.py`; nine messages built plurals by hand.
- Shared wording (`KINDS`, "No configuration loaded", the config path prompt) was copied
  across commands.

**Why it mattered.** Each change had to be made in every copy, and a copy that was missed
would quietly behave differently from the others.

**Change.** A table-driven `_remove` and `NEW_ENTRIES` table; one `read_into_session` that
returns the error while each command keeps its own wording; `ask_missing_export_options` and
`EXPORT_OPTIONS` in `commands/export_flow.py`; `print_config` built from per-section helpers;
`model/schedule_format.py` (`clock_text`, `DAY_NAMES`) and `model/wording.py` (`plural`);
shared constants in `commands/common.py`.

**Evidence.** The existing command tests (97–100% coverage) passed throughout. Where a case
was untested, a pinning test was added first (deleting a course's only faculty member, the
exact `run` load messages). `print_config`'s output was compared byte for byte against the
old code on three configurations, and every rewritten plural was compared against the
original expression (44 cases, no differences).

### 5. The Configuration Editor's actions were repeated and inconsistent

**Problem.** `frontend/src/modes/editor/ConfigEditor.jsx` wrote every action inline: the
same save logic four times, Cancel six times, Undo/Redo twice, Load JSON twice. The handlers
in `state/eventHandlers.js` used four naming styles (`Load`, `Empty_Click`,
`ValidateAndSaveItem`, `pushToHist`), and front-end names did not match the backend's
(`FLAG_NAMES` for `optimizer_flags`, `TogglePattern` for the `disabled` field). The ⚠ field
error was copied into six components, the "warn before closing the tab" effect into two,
and the weekday fallback and `toNumber` into six files each.

**Why it mattered.** The actions could not be compared side by side, so their differences
(when each one records an undo step or refreshes) were invisible; finding the backend code
behind a control meant guessing its name.

**Change.** One block of named `handle*` actions with a comment stating how they differ;
`saveWithUndo`; camelCase verb names (`loadFile`, `startNewConfig`, `saveItem`,
`recordUndoStep`); names that match the backend (`OPTIMIZER_FLAG_NAMES`,
`togglePatternDisabled`); and shared `LoadJsonButton`, `FieldError`, `useWarnBeforeUnload`,
`weekdaysFrom`, and `toNumber`.

**Evidence.** The ten Playwright tests (including undo and redo) pass, and the rendered HTML
of six screens (empty editor, loaded editor, an add dialog with a field error, an edit
dialog, the Generator, the Viewer) matches `develop` exactly, except the Generator's
"Number of schedules" and "Optimizer options", now "Generation limit" and "Optimizer flags"
to match the editor and the backend.

### 6. Tests depended on the developer's machine

**Problem.** `tests/test_config_editor.py` started one shared server on port 8000 without
`--no-browser`, so it opened a browser window, talked to whatever else was on port 8000,
made each test depend on the one before, and waited up to 5 s per test for a dialog. It
failed when the GUI wasn't built. `tests/test_config_memento.js` ran nowhere and only worked
from inside `tests/`. Coverage counted the test files themselves.

**Why it mattered.** `uv run pytest` was not reliable on a fresh checkout, and the frontend's
only unit test could break without anyone noticing.

**Change.** Each browser test starts its own server on a free port and is skipped with a
clear reason until the GUI is built; fixed waits became `expect(...)`. `npm test` runs the
memento test, and CI runs it. `[tool.coverage.run]` measures only the application, and CI
prints the Model's coverage on its own.

**Evidence.** The browser tests take 22 s instead of 33 s, pass in any order, and leave no
servers running. Model coverage is 97%.

### 7. Obsolete code and outdated documentation

**Problem.** About 1,600 lines nothing used: four stale CSS files in `frontend/src/layout/`,
`model/config_finder.py`, a committed run output, the unused `/api/config/load_empty` route,
`SegmentedControl`, `pickFile()`, `AREAS`, unused fields (`Session.has_config`,
`Session.schedule_path`, `_Pending.entry_id`), leftover AI-chat notes, and the shell's
`PLACEHOLDERS` naming from Sprint 1. This README also described the shell as "a second view
on the same Model", which it is not.

**Why it mattered.** Dead code and wrong documentation send readers to the wrong place: the
`layout/` CSS had already drifted from the `styles/` copies the app actually loads.

**Change.** Removed the unused code and files, cleaned the notes, renamed `PLACEHOLDERS` to
`COMMANDS`, and corrected the README's MVC description.

**Evidence.** Each removal was confirmed unused by searching the code, tests, and docs; the
full test suite, lint, `ty`, and both frontend builds pass after it.

## Layout

```
src/zimpasta/
  cli.py            shell entry point: welcome page, command prompt, the command registry
  command.py        CommandSpec / Invocation / Registry and evaluate(), the one execution path
  session.py        Session: state shared by every shell command (config, config_path, results)
  console.py        Console protocol (ask / say) and the stdin/stdout implementation
  prompts.py        validated prompts (ask_int, ask_yes_no, ask_choice, ask_menu, ask_format,
                    ask_output_path) and the fixed acceptance-scenario messages
  welcome_page.py   the welcome banner
  view.py           text summary and table for the in-session schedules
  model/            the Model: the GUI's, except the shell's last three; both use generate.py
                    and schedule_format.py
    workspace.py      ConfigWorkspace: the configuration, validated edits, unsaved changes
    references.py     who refers to what: delete impact, cascades, renames
    issues.py         library validation errors located by area, item, and field
    defaults.py       starting time slots and patterns for a new configuration
    catalog.py        choices and help text for form controls, read from the library
    generation_job.py background generation with per-run overrides, progress, cancel
    schedules.py      ScheduleSet: import, export, room and faculty views
    schedule_format.py clock_text() and DAY_NAMES: how every schedule view writes times
    wording.py        plural(): counted nouns in messages ("1 problem", "3 problems")
    observable.py     Subject: change notifications from the workspace and schedule set
    accounts/         user accounts and saved states (docs/accounts.md): service.py,
                      records.py (the store's interface), sql_store.py, passwords.py
    generate.py       schedule generation through the library's Scheduler
    config_loader.py  load_config(path): read a configuration file (shell)
    results.py        ScheduleStore: the shell's generated schedules
    export.py         the shell's JSON and CSV export with overwrite protection
  controller/       the Controller
    app_controller.py AppController: one method per GUI action
    assistant/        the AI chat: session.py (transcript, loop), tools.py, prompt.py,
                      client.py (OpenAI); see docs/assistant.md
    routes.py         the /api routes
    errors.py         one JSON error shape for every failure
    security.py       localhost only; no cross-site requests
    static.py         serves the built GUI (src/zimpasta/web/, not committed)
    api.py            create_app(): the FastAPI application
  gui.py            zimpasta --gui: pick a port, start uvicorn, open the browser
  browser.py        the browser version: the API in process on Pyodide (docs/cloudflare-pages.md)
  commands/         one module per shell command, each exposing SPECS
    load_config.py, save_config.py, print_config.py    load, save, print
    add.py, modify.py, delete.py                       add, modify, delete
    run.py, results.py, export_flow.py                 run schedule, schedules ...
    display_schedules.py                               display
    help.py                                            help
    common.py                                          shared wording and the config loader
tests/
  conftest.py       fixtures: config_data, config, config_file (from tests/fixtures/)
  fixtures/         minimal_config.json: two courses, solved in milliseconds
  helpers.py        ScriptedConsole and a fake scheduler for tests
  model/            Model tests
  controller/       AppController use cases and HTTP API tests
  test_config_editor.py   the Configuration Editor in a browser (Playwright)
frontend/           the View: React + Vite, JavaScript (see docs/gui.md)
  package.json, package-lock.json, .nvmrc, vite.config.js, eslint.config.js
  public/new_config.json   the configuration New starts from
  src/
    main.jsx, router.jsx, App.jsx, modes.js   entry, routes, frame, the three modes
    api/client.js     every API call
    api/backend.js    the server, or Python in a Web Worker (api/browser/) for build:browser
    state/            app state polling, useAction, useWarnBeforeUnload, toasts,
                      eventHandlers.js (editor actions)
    components/       Button, Card, Dialog, ...
    layout/           header, connection banner, error pages
    modes/editor|generator|viewer/   one folder per mode
    styles/           design tokens and component styles from the mockups
  scripts/          build-browser.mjs and test-browser.mjs: the browser version
examples/
  sample_config.json   the library's department example
```

## Adding your feature

**GUI features** (the three Sprint 2 modes) start from [docs/gui.md](docs/gui.md): your
mode's folder in `frontend/src/modes/`, calls through `frontend/src/api/client.js`, and any
new server-side workflow as an `AppController` method with pytest tests.

**Shell commands** follow these steps:

1. Branch from `develop`: `git switch -c feat/<your-feature> develop`.
2. Create `src/zimpasta/commands/<feature>.py` with a `SPECS` tuple of `CommandSpec`s.
   Each spec declares the grammar (positionals and options), a **handler**
   `(console, session, invocation) -> None` that does the work for a complete command and
   never prompts for arguments, and a **builder** `(console, session, invocation) ->
   Invocation | None` that asks for whatever required values are missing (use
   `invocation.missing()` and `invocation.with_values(...)`) and returns `None` if the
   user cancels. Read values with `invocation.get("name")`.
3. In `src/zimpasta/cli.py`, add your `SPECS` to `COMMANDS`. Keep the grammar the team
   agreed on. `commands/delete.py` is a good model to follow.
4. Test with `ScriptedConsole` from `tests/helpers.py`: call `evaluate(console, session,
   "your command line", Registry(SPECS))` for the direct path and a bare verb for the
   builder path, then assert on `console.output` and the `Session`. The `config` and
   `config_file` fixtures give you a small valid configuration to start from. Keep tests on
   that fixture rather than `examples/sample_config.json` so the suite stays fast.
5. Use the library, do not copy it: `CombinedConfig` and its nested models, their
   validation, `Scheduler`, and `scheduler.writers` are the source of truth.
   `CombinedConfig.edit_mode()` applies a group of changes atomically and rolls back on a
   validation error. Never read `examples/sample_config.json` from a command; work on
   `session.config`, and leave writing it to disk to `save`.
6. A `course_id` is not unique: a configuration lists one entry per section, so the example
   has `CMSC 140` twice. A lookup by id can match several entries, so decide how your
   command picks one (`delete` uses `--section`).

## Known limitations

- The native *Save As* dialog exists only in Chromium browsers (Chrome, Edge); elsewhere
  saving downloads the file to the browser's download folder.
- Cancelling generation takes effect after the schedule being solved finishes, since the
  solver can't be interrupted mid-schedule.
- One session per server: two browser tabs share the same configuration and schedules.
- The browser version generates at most 5 schedules per run, solves about 3× slower, answers
  nothing else while a schedule is being solved, and loses its session when the tab closes.
- The AI assistant needs `uv run zimpasta --gui` and an OpenAI key; the hosted browser
  version has no assistant. It answers one message at a time.
- Schedule PDFs use the PDF format's built-in Helvetica, which has Western European
  characters only: other letters lose their accents (*Nguyễn* prints as *Nguyen*) or print
  as *?*. A PDF covers one schedule; export each schedule you need.
- The Viewer's timetable covers 08:00–20:00. A meeting outside those hours is cut off or
  left off the grid; the Table view lists every meeting.

## Conventions

- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):
  `feat:`, `fix:`, `test:`, `docs:`, `chore:`.
- Open pull requests against `develop` and fill in `.github/PULL_REQUEST_TEMPLATE.md`.
- CodeRabbit reviews each pull request automatically, guided by `.coderabbit.yaml`. It only
  comments; a teammate still approves. A branch created before that file was merged needs
  `develop` merged into it to be reviewed.
- Keep `uv.lock` committed and run `uv sync` after pulling.

## Feature notes

- [docs/gui.md](docs/gui.md): how the GUI is organized and how to build a mode on it.
- [docs/web-api.md](docs/web-api.md): the JSON API between the GUI and the Model.
- [docs/accounts.md](docs/accounts.md): accounts and saved states: setup, acceptance
  criteria, API, and tests.
- [docs/assistant.md](docs/assistant.md): the AI assistant: key setup, tools, safeguards,
  the chat API, and its tests.
- [docs/cloudflare-pages.md](docs/cloudflare-pages.md): the browser version on Cloudflare
  Pages, with Python running in the page, and its pull request previews.
- [docs/run-scheduler.md](docs/run-scheduler.md): schedule generation, in-session results,
  and JSON/CSV export in the shell.
- The other commands are documented in their module docstrings: `commands/delete.py`
  (sections and reference stripping), `commands/display_schedules.py` (the CSV and JSON
  layouts it reads), and `commands/load_config.py`, `save_config.py`, `print_config.py`.
