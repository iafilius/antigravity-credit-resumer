---
name: credit-resumer
description: Check live Antigravity 5-hour and weekly credit quota pools, inspect the armed interrupted-chat queue, view overflow safety-fuse alerts, or adjust tunable auto-resumer settings (`maxConcurrentResumes`, `overflowPolicy`, `resumeStaggerSeconds`).
---

# Credit Auto-Resumer (`/credit-resumer`)

Use this skill when the user asks about their current Antigravity credit quota, armed conversations waiting for refill, overflow safety-fuse alerts, or auto-resumer configuration inside **Antigravity App**.

## Quick Status Check

Run the read-only CLI against `~/.gemini/antigravity-credit-resumer/state.json`:

```bash
node ~/.gemini/config/plugins/antigravity-credit-resumer/cli.js status
```

For machine-readable JSON output:

```bash
node ~/.gemini/config/plugins/antigravity-credit-resumer/cli.js status --json
```

## Configuration

User-tunable settings live in `~/.gemini/antigravity-credit-resumer/config.json` and hot-reload on the next polling tick without restarting Antigravity App:

- `modelSelectionMode`: `"stick"` (wait for current model pool) or `"auto"`
- `resumePrompt`: prompt dispatched on refill (default `"continue"`)
- `checkInterval`: normal polling interval in seconds (default `60`)
- `weeklyCheckIntervalMinutes`: adaptive early-renewal polling interval under weekly cap (default `30`)
- `maxConcurrentResumes`: maximum interrupted root chats resumed per refill wave (default `10`)
- `overflowPolicy`: `"halt"` (hard circuit-breaker — dispatches 0 chats and raises an alert when candidates exceed `maxConcurrentResumes`) or `"cap"` (resumes the top `maxConcurrentResumes` most recent chats staggered and alerts about skipped chats)
- `resumeStaggerSeconds`: delay in seconds between consecutive resumes in a batch (default `5`)
- `notificationsEnabled`: toggle macOS notifications on refill batches and overflow alerts (default `true`)
- `debugLogging`: enable verbose tick diagnostics (default `false`)

## In-App Dashboard

When running inside `Antigravity.app`, surface the interactive side pane dashboard pill whenever the user asks for status, quota meters, armed conversations, overflow alerts, or settings:

```markdown
[Credit Auto-Resumer](sidecar://antigravity-credit-resumer/resumer/)
```

Users can also open **Credit Auto-Resumer** directly from the conversation **`+` Side Pane / Toolbar** or full-page from the **Antigravity Sidebar** to view live 5-hour/weekly quota bars, armed conversations, and overflow alerts, or to edit settings interactively.
