# Socratic Tutor

A local learning workspace for Jane Street’s Socratic Tutor skill. Choose a topic, answer one question at a time, and return to the same question and skill map after closing the browser. Your topic history also informs which prerequisites and adjacent topics appear on the dashboard.

## Deploy locally

These steps set the tutor up on a Linux or macOS machine. You need Git and Node.js 22.13 or newer. The project was tested with Node.js 22.23.4. There is no build step.

1. Clone the repository and install the runtime dependencies. Copy the clone URL from the repository’s **Code** button.

   ```sh
   git clone <repository-url> socratic-tutor
   cd socratic-tutor
   npm ci --omit=dev
   ```

   Use plain `npm ci` if you also want to run the browser smoke test.

2. For live tutoring, install at least one agent CLI and sign in as the user who will run the tutor. Skip this step to use only the offline demo.

   ```sh
   codex login          # Codex
   claude auth login    # Claude Code
   ```

3. Start the server, then open **http://127.0.0.1:4317**.

   ```sh
   npm start
   ```

   If the tutor is already running, the command prints its address. Press Ctrl+C to stop it.

| Variable | Default | Purpose |
| --- | --- | --- |
| `TUTOR_PORT` | `4317` | Port on `127.0.0.1` |
| `TUTOR_DB` | `.data/tutor.sqlite` | SQLite file, relative to the project directory |

For example, `TUTOR_PORT=8080 npm start`. The server has no login and listens only on loopback.

### Open it from another machine

Run this on the machine with the browser, replacing `<tutor-host>` with the SSH hostname of the machine running the tutor. Keep the tunnel open and visit **http://127.0.0.1:4317**.

```sh
ssh -N -L 4317:127.0.0.1:4317 <tutor-host>
```

### Keep it running with systemd

On Linux, a user service can start the tutor when you log in and restart it after a crash. Run this from the project directory. It records the current project path and `PATH`, so run it again if the project, Node.js or the agent CLIs move.

```sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/socratic-tutor.service <<EOF
[Unit]
Description=Socratic Tutor

[Service]
WorkingDirectory=$PWD
Environment="PATH=$PATH"
ExecStart="$(command -v npm)" start
Restart=on-failure

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now socratic-tutor
```

Read the logs with `journalctl --user -u socratic-tutor`. To start the tutor at boot without logging in, run `loginctl enable-linger`.

### Update and back up

```sh
git pull
npm ci --omit=dev
```

Then restart the tutor with `systemctl --user restart socratic-tutor`, or stop it and run `npm start` again.

Lessons and the learning profile live in `.data/`, which Git ignores. Stop the tutor before copying that directory to a backup or another machine, so that the copy is consistent.

## Develop with Cauldron

In Cauldron, open the project picker and add the absolute path to this checkout. Choose **socratic-tutor**, describe a feature in **New outcome**, then select **Plan outcome**. Review the proposed approaches and build the ones you want to compare.

Each path installs its own dependencies and runs `npm test`. **Start preview** launches the tutor on a separate port with a fresh database in that path’s `.data/preview.sqlite`. Use **Open offline demo** to compare versions without signing in. Merging a path updates the checked-out branch. Restart the regular tutor separately when you want to run the merged version.

## Try a lesson

1. Drag the slope slider on the new-topic page. Choose **Open offline demo** to try Linear functions with numeric answers and coordinate pairs.
2. In the first question, try `The y-axis comes first.` or enter `(2, 3)`. Reload and verify the next question is still open. Finish all five diagnostic questions.
3. Select **Build a linear model** in the map. Follow its prerequisite links, inspect the evidence for a skill, or choose it for practice. Open **Question options** to change difficulty or request help.
4. If you reversed the axes, **Suggested next topics** will offer the coordinate plane. **Why this topic?** jumps to the saved exchange. Choosing the suggestion pre-fills a new topic for you to confirm.
5. For open-ended tutoring, choose **New topic** and select an authenticated agent. Try `Reading and graphing linear functions from plotted points`. Choose the target, start the diagnostic, then switch agents or models before submitting an answer.

## Live agents

| Provider | Interface and sign-in |
| --- | --- |
| Codex | Tested with Codex CLI 0.180.0. Uses the existing ChatGPT sign-in via `codex exec`. Structured output comes from `--output-schema`, with a thread ID from JSONL events. [Official Codex documentation](https://developers.openai.com/codex/non-interactive-mode) |
| Claude Code | Tested with Claude Code 2.1.358. Uses the existing Claude subscription sign-in via `claude --print --output-format json --json-schema …`. The adapter reads `structured_output` and `session_id`. [Official headless documentation](https://code.claude.com/docs/en/headless) |

Both use the CLI’s normal authentication. From the account running the server, check `codex login status` or `claude auth status` if an agent fails. Subscription usage and organization policy apply. The app has no API key settings. Its process passes prompts over stdin and uses fresh temporary working directories. Codex uses a read-only sandbox with its shell, web, plugins and subagents disabled. Claude uses an empty tool list, strict MCP configuration and empty local settings sources. Claude’s managed settings can still apply. Claude runs in safe mode. The application filters the child process environment and omits API key variables, unrelated tokens and parent agent session IDs. The status indicator checks only the sign-in command’s exit code, so a signed-in provider may still hit a usage limit.

Choose another live provider or model version from the button in the Tutor panel before sending a response. The next successful turn saves the choice and uses the same lesson state. **Default model** leaves the choice to the CLI. The Codex list comes from its model catalog (`codex debug models`). Claude Code has no listing command, so the app keeps its own list of exact versions, such as Opus 5.6 and Opus 5.5, in `src/providers.js`. Add new releases there. A listed model may still be unavailable to your account, in which case the turn fails and you can choose another. The chosen model grades the answer, writes the question and runs any profile update that turn starts. Provider references are diagnostic identifiers. The app reconstructs context from SQLite for each invocation and uses ephemeral CLI sessions. Live providers receive the current lesson state, recent turns, the learning profile and the response for processing. A profile update sends past answers from all live topics to the selected provider. The offline demo keeps all processing on the machine running the tutor. The web server binds to loopback, validates the request host and origin, and assumes a single trusted local user. SQLite data is private to the server user by default and is stored without application-layer encryption.

## Teaching and persistence

- **Diagnostic and placement.** Up to five questions adapt to the reasoning in your answers. Each new skill starts at level 2 or below. The difficulty rises one level after a correct answer, holds after a partial one and drops two after a miss. Choose **I haven’t used this yet** to move on without recording an attempt or a miss. The map marks that skill “New to you”, and practice opens it with a short introduction. The grader assesses what you demonstrated without seeing the planned difficulty. Two distinct independent checks, including unaided recall, can confirm a level. A single strong answer leads to a confirmation question. Relevant details about other skills appear as linked evidence and help set the next challenge. One good or partial answer gives an estimate, such as “Looks like 3/5”, which never counts as a confirmed level. Skills the diagnostic did not reach say “Not checked yet”. The map counts confirmed, estimated and unchecked skills, and shows a percentage toward the target only once every skill has a confirmed level. The map links each skill to up to three earlier prerequisites.
- **Practice.** Levels run from 0 to 5. Progress requires at least two independent checks, including an unaided recall check. Level 5 additionally requires evidence of edge-case reasoning and teach-back. The tutor asks one question at a time, narrows the question after a miss, and explains after two misses before retesting. Practice controls allow a hint, difficulty change, or a one-question answer override. Typing `show progress` brings the local map into focus.
- **Review and assessment.** The scheduler interleaves due skills during practice and offers reviews on completed topics. The intervals are 1, 3, 7, 14 and 30 days. Active practice can also trigger a review after 4, 8, 16, 32 or 64 attempts. Completed topics use the calendar schedule. A failed recall lowers the skill and returns it to practice. After every skill meets the selected target, the final assessment requires one check per skill and one integrative problem. A missed check sends the learner back to practice.
- **Recommendations.** Suggestions come from evidence in the learner’s actual answers and display the source topic and skill. The dashboard hides recommendations during diagnostics and final assessments, links each suggestion to a saved attempt, and filters existing topics. A learner chooses which to start. The separate topic status indicates when a topic has passed its assessment.
- **Learning profile.** The Profile page describes how you tend to answer across live topics: what you do well, what to strengthen, and what kind of question helps. Each insight cites at least two saved answers and shows the instruction it gives the tutor. A table compares how sure your wording sounded with how the answers were graded. Confidence is inferred from wording alone, so an unhedged answer counts as “stated plainly”. The profile updates in the background once five new graded answers accumulate, using that turn’s provider, or on request after three. Mark an insight **Not accurate** to stop the tutor using it, or write your own preferences, which take priority. The profile shapes the framing and angle of practice and review questions. It never reaches the grader and never changes skill choice, levels or evidence rules. Diagnostics and final assessments use only your written preferences, and their answers stay out of the profile until the assessment ends. Demo answers are excluded.
- **Storage.** SQLite WAL stores structured topic snapshots and a revisioned turn history. Each successful turn atomically writes the new state and the turn record, including the question, learner response, grade/evidence, aid status, and provider references. Skill levels, misconceptions, open question, pending reviews and suggestions live in the snapshot. Revision checks reject stale writes and repeated request IDs are idempotent. Reloading the topic URL resumes the exact saved question. The browser watches in-flight work after a reload and stores unsent drafts in tab-scoped session storage. The lesson itself lives in the database.
- **Browser.** The responsive interface uses native controls, accessible skill details, plain-text transcripts, interactive numeric plots with keyboard controls and a data table, and step diagrams. Both providers use the same JSON Schema contracts with local validation. Visuals use bounded data rendered with fixed DOM elements.

## Verify

```sh
npm test
npx playwright install chromium --only-shell
npm run smoke
npm run smoke -- --live
npm run smoke -- --live --placement
```

The browser smoke test uses a temporary database and an ephemeral loopback port. Offline mode covers a mobile viewport, an interactive plot, a server restart and browser reload, diagnosis, history and choosing an evidence-backed suggestion. Live mode starts with Codex, reloads after a restart, submits a response using Claude Code, and checks both providers’ references and the saved evidence. Add `--placement` to reload mid-request, complete the live diagnostic, check the graph, and follow a recommendation back to the original response. Both live modes consume provider usage and use synthetic learner answers. Set `TUTOR_TEST_PRIMARY` and `TUTOR_TEST_ALTERNATE` to `codex` or `claude` to select the providers for the live test. On headless Linux, Chromium also needs graphical runtime libraries. An existing compatible Chromium can be supplied through `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

On Linux, the test also loads any libraries it finds in the ignored `.data/chromium-libs` directory. To fill that directory on x86-64 Fedora without installing system packages, run the following after installing Chromium.

```sh
tutor_browser_libs=$(mktemp -d)
(
  cd "$tutor_browser_libs" || exit 1
  dnf download atk.x86_64 at-spi2-atk.x86_64 at-spi2-core.x86_64 \
    libXcomposite.x86_64 libXdamage.x86_64 libXrandr.x86_64 libXi.x86_64 alsa-lib.x86_64
  for tutor_rpm in ./*.rpm; do
    rpm2cpio "$tutor_rpm" | cpio -idmu --quiet '*/lib64/*'
  done
)
install -d -m 700 .data/chromium-libs
cp -a "$tutor_browser_libs"/usr/lib64/*.so.* .data/chromium-libs/
npm run smoke
```

## Limits and next steps

This is a single-user MVP with one in-flight turn per server. A provider grades the substance of an answer and writes the question. JSON Schema validates structure, while teaching quality, judgment and factual accuracy still depend on the model. Visuals appear when they fit the question. A normal live response uses two CLI calls, each with a 95-second timeout. A profile update adds one call and runs beside lesson turns. Its insights are a model’s reading of your answers and can be wrong. A question that fails the single-question check gets one regeneration using the existing grade. A failed or interrupted turn keeps the last committed question open. Practical exercises are evaluated from pasted examples and code output. The scripted demo supports the independent target (4/5). Live lessons can switch between the two real providers. Lessons created before prerequisite links were available still load with their original skills and evidence. Only newly created maps have explicit dependency links.

Useful next steps are to evaluate grades against a hand-scored set of answers, add an export of the learner’s data, and add further typed visualizations where the curriculum calls for them.

## Attribution

Jane Street Group, LLC’s `socratic-tutor` skill is vendored at revision `45a7e47ad18b692e0df94df5619bc38b482f3d51` under the MIT License. This project supplies the upstream teaching prompts with app-specific constraints and implements the app’s skill map and automatic save/resume flow. [Pinned upstream skill](https://github.com/janestreet/agent_skills/blob/45a7e47ad18b692e0df94df5619bc38b482f3d51/socratic-tutor/SKILL.md) · [Vendored license](vendor/jane-street/LICENSE.md)
