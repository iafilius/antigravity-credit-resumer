export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Antigravity Credit Auto-Resumer</title>
  <script src="/preload.js"></script>
  <style>
    :root {
      color-scheme: light dark;
      --fallback-bg: #0f1117;
      --fallback-card: #181c26;
      --fallback-border: #2a3142;
      --fallback-text: #e6eaf2;
      --fallback-muted: #9aa4b8;
      --fallback-accent: #4f8cff;
      --fallback-accent-fg: #ffffff;
      --fallback-err: #e74c3c;
      --bg: var(--background, var(--fallback-bg));
      --card-bg: var(--card, var(--fallback-card));
      --line: var(--card-border, var(--border, var(--fallback-border)));
      --text: var(--foreground, var(--fallback-text));
      --muted-text: var(--muted-foreground, var(--fallback-muted));
      --accent: var(--primary, var(--fallback-accent));
      --accent-fg: var(--primary-foreground, var(--fallback-accent-fg));
      --ok: #2ecc71;
      --warn: #f39c12;
      --err: var(--error, var(--fallback-err));
      --radius: 10px;
      --ui-font: var(--font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      --mono-font: var(--editor-font-family, ui-monospace, SFMono-Regular, Menlo, monospace);
    }
    @media (prefers-color-scheme: light) {
      :root {
        --fallback-bg: #f5f7fb;
        --fallback-card: #ffffff;
        --fallback-border: #dce2ee;
        --fallback-text: #1c2230;
        --fallback-muted: #5c667a;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: var(--ui-font);
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      line-height: 1.45;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
      gap: 10px;
      flex-wrap: wrap;
    }
    .title { font-size: 16px; font-weight: 700; margin: 0; }
    .badge {
      display: inline-block;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: var(--line);
    }
    .badge.ok { background: rgba(46, 204, 113, 0.18); color: var(--ok); }
    .badge.warn { background: rgba(243, 156, 18, 0.2); color: var(--warn); }
    .badge.err { background: rgba(231, 76, 60, 0.22); color: var(--err); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 12px;
      margin-bottom: 14px;
    }
    .card {
      background: var(--card-bg);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 14px;
      margin-bottom: 12px;
    }
    .card h2 {
      font-size: 13px;
      margin: 0 0 10px 0;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted-text);
    }
    .alert {
      border: 1px solid var(--err);
      background: rgba(231, 76, 60, 0.12);
      border-radius: var(--radius);
      padding: 12px 14px;
      margin-bottom: 14px;
    }
    .alert-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }
    .meter-row { margin-bottom: 10px; }
    .meter-label {
      display: flex;
      justify-content: space-between;
      margin-bottom: 4px;
      font-size: 12px;
    }
    .bar {
      height: 8px;
      border-radius: 999px;
      background: var(--line);
      overflow: hidden;
    }
    .bar-fill {
      height: 100%;
      background: var(--accent);
      transition: width 0.25s ease;
    }
    .bar-fill.low { background: var(--warn); }
    .bar-fill.empty { background: var(--err); }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    th, td {
      text-align: left;
      padding: 6px 8px;
      border-bottom: 1px solid var(--line);
      vertical-align: top;
    }
    th { color: var(--muted-text); font-weight: 600; }
    .muted { color: var(--muted-text); }
    .form-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 10px;
    }
    label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
    input, select {
      padding: 6px 8px;
      border-radius: 6px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--text);
      font-size: 12px;
    }
    .check-row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 10px;
      flex-wrap: wrap;
    }
    .check-row label { flex-direction: row; align-items: center; margin-right: 12px; }
    button {
      padding: 6px 12px;
      border-radius: 6px;
      border: none;
      background: var(--accent);
      color: var(--accent-fg);
      font-weight: 600;
      font-size: 12px;
      cursor: pointer;
    }
    button.secondary {
      background: transparent;
      border: 1px solid var(--line);
      color: var(--text);
    }
    .status-msg { margin-left: 10px; font-size: 12px; color: var(--ok); }
    code { font-family: var(--mono-font); font-size: 11px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">Antigravity Credit Auto-Resumer</h1>
      <div class="muted" id="metaLine">Loading live state...</div>
    </div>
    <div>
      <span class="badge" id="stateBadge">INITIALIZING</span>
    </div>
  </div>

  <div id="alertContainer"></div>

  <div class="grid" id="poolsGrid"></div>

  <div class="card">
    <h2>Armed Interrupted Conversations (<span id="queueCount">0</span>)</h2>
    <div id="queueContainer" class="muted">No conversations waiting for refill.</div>
  </div>

  <div class="card">
    <h2>Recent Resumption Events</h2>
    <div id="eventsContainer" class="muted">No events recorded yet.</div>
  </div>

  <div class="card">
    <h2>Tunable Settings (Hot-Reload)</h2>
    <form id="configForm">
      <div class="form-grid">
        <label>
          Max Concurrent Resumes
          <input type="number" id="maxConcurrentResumes" min="1" max="100" value="10" />
        </label>
        <label>
          Overflow Policy (&gt; Max)
          <select id="overflowPolicy">
            <option value="halt">halt (Hard circuit-breaker — 0 sent + alert)</option>
            <option value="cap">cap (Resume top N most recent + alert)</option>
          </select>
        </label>
        <label>
          Stagger Delay (seconds)
          <input type="number" id="resumeStaggerSeconds" min="0" max="300" value="5" />
        </label>
        <label>
          Poll Interval (seconds)
          <input type="number" id="checkInterval" min="5" max="3600" value="60" />
        </label>
        <label>
          Weekly Cap Poll (minutes)
          <input type="number" id="weeklyCheckIntervalMinutes" min="1" max="1440" value="30" />
        </label>
        <label>
          Resume Prompt
          <input type="text" id="resumePrompt" value="continue" />
        </label>
      </div>
      <div class="check-row">
        <label><input type="checkbox" id="notificationsEnabled" checked /> OS Notifications</label>
        <label><input type="checkbox" id="debugLogging" /> Debug Logging</label>
        <button type="submit">Save Settings</button>
        <span class="status-msg" id="saveStatus"></span>
      </div>
    </form>
  </div>

  <script>
    let configDirty = false;
    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
    }
    function pct(frac) {
      if (typeof frac !== 'number') return 'N/A';
      return (frac * 100).toFixed(1) + '%';
    }
    function relTime(iso) {
      if (!iso) return 'N/A';
      const ms = Date.parse(iso) - Date.now();
      if (isNaN(ms)) return iso;
      if (ms <= 0) return 'due now';
      const mins = Math.ceil(ms / 60000);
      const d = Math.floor(mins / 1440);
      const h = Math.floor((mins % 1440) / 60);
      const m = mins % 60;
      const parts = [];
      if (d) parts.push(d + 'd');
      if (h) parts.push(h + 'h');
      if (m || parts.length === 0) parts.push(m + 'm');
      return 'in ' + parts.join(' ');
    }
    function barClass(frac) {
      if (typeof frac !== 'number') return '';
      if (frac <= 0.001) return 'empty';
      if (frac <= 0.1) return 'low';
      return '';
    }
    function badgeClass(state) {
      if (state === 'MONITORING') return 'ok';
      if (state === 'OVERFLOW_HALTED' || state === 'WEEKLY_LIMIT' || state === 'WAITING_FOR_REFILL' || state === 'SCHEMA_DRIFT') return 'err';
      return 'warn';
    }

    async function apiFetch(url, options) {
      if (window.sidecar && typeof window.sidecar.fetch === 'function') {
        return window.sidecar.fetch(url, options);
      }
      return fetch(url, options);
    }

    async function ackAlert() {
      await apiFetch('/api/alerts/ack', { method: 'POST' });
      await refresh();
    }

    function render(state) {
      const badge = document.getElementById('stateBadge');
      badge.textContent = state.operationalState || 'UNKNOWN';
      badge.className = 'badge ' + badgeClass(state.operationalState);

      document.getElementById('metaLine').textContent =
        'v' + (state.version || '?') +
        ' · Hub PID ' + (state.hubPid || '?') +
        ' · Next poll ' + relTime(state.nextPollAt) +
        ' (' + (state.pollIntervalSeconds || 60) + 's)';

      const alertEl = document.getElementById('alertContainer');
      const alert = state.activeOverflowAlert;
      if (alert && !alert.acknowledged) {
        const rows = (alert.candidates || []).map(c =>
          '<tr><td><code>' + esc(c.cascadeId.slice(0, 8)) + '</code></td><td>' + esc(c.summary || '(untitled)') + '</td><td>' + esc(c.action) + '</td></tr>'
        ).join('');
        alertEl.innerHTML =
          '<div class="alert">' +
            '<div class="alert-head">' +
              '<strong>Safety Fuse Alert (' + esc(alert.policy.toUpperCase()) + '): ' + esc(alert.totalCandidates) + ' candidates &gt; max ' + esc(alert.maxConcurrentResumes) + '</strong>' +
              '<button class="secondary" onclick="ackAlert()">Acknowledge</button>' +
            '</div>' +
            '<div>' + esc(alert.message) + '</div>' +
            (rows ? '<table style="margin-top:8px"><thead><tr><th>ID</th><th>Conversation</th><th>Action</th></tr></thead><tbody>' + rows + '</tbody></table>' : '') +
          '</div>';
      } else {
        alertEl.innerHTML = '';
      }

      const pools = Object.values(state.pools || {});
      document.getElementById('poolsGrid').innerHTML = pools.map(p => {
        const fh = typeof p.fiveHourFraction === 'number' ? p.fiveHourFraction : null;
        const wk = typeof p.weeklyFraction === 'number' ? p.weeklyFraction : null;
        return '<div class="card" style="margin-bottom:0">' +
          '<h2>' + esc(p.displayName) + (p.waitingForRefill ? ' · WAITING' : '') + (p.weeklyCapped ? ' · WEEKLY CAP' : '') + '</h2>' +
          '<div class="meter-row">' +
            '<div class="meter-label"><span>5-Hour Window</span><span>' + pct(fh) + ' (' + relTime(p.fiveHourResetTime) + ')</span></div>' +
            '<div class="bar"><div class="bar-fill ' + barClass(fh) + '" style="width:' + Math.round((fh ?? 0) * 100) + '%"></div></div>' +
          '</div>' +
          '<div class="meter-row" style="margin-bottom:0">' +
            '<div class="meter-label"><span>Weekly Window</span><span>' + pct(wk) + ' (' + relTime(p.weeklyResetTime) + ')</span></div>' +
            '<div class="bar"><div class="bar-fill ' + barClass(wk) + '" style="width:' + Math.round((wk ?? 0) * 100) + '%"></div></div>' +
          '</div>' +
        '</div>';
      }).join('');

      const armed = state.armedConversations || [];
      document.getElementById('queueCount').textContent = String(armed.length);

      if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.setTabTitle === 'function') {
        let tabTitle = 'Credit Auto-Resumer';
        if (alert && !alert.acknowledged) {
          tabTitle = '⚠ ' + alert.totalCandidates + ' ' + (alert.policy === 'halt' ? 'halted' : 'overflow') + ' · Resumer';
        } else if (armed.length > 0) {
          tabTitle = '⏳ ' + armed.length + ' armed · Resumer';
        } else {
          const fracs = pools
            .map(p => (typeof p.effectiveFraction === 'number' ? p.effectiveFraction : null))
            .filter(v => v !== null);
          if (fracs.length > 0) {
            const minPct = Math.round(Math.min(...fracs) * 100);
            tabTitle = minPct + '% · Resumer';
          }
        }
        window.sidecar.ui.setTabTitle(tabTitle);
      }
      document.getElementById('queueContainer').innerHTML = armed.length === 0
        ? '<span class="muted">No conversations waiting for refill.</span>'
        : '<table><thead><tr><th>Conversation</th><th>Pool</th><th>Model</th><th>Reason</th></tr></thead><tbody>' +
          armed.map(c =>
            '<tr><td>' + esc(c.summary || c.cascadeId) + '<div class="muted"><code>' + esc(c.cascadeId.slice(0, 8)) + '</code> ' + esc(c.workspaceUri || '') + '</div></td>' +
            '<td>' + esc(c.quotaPool) + '</td><td>' + esc(c.modelLabel || c.modelId || 'default') + '</td><td>' + esc(c.armedReason || '-') + '</td></tr>'
          ).join('') + '</tbody></table>';

      const events = (state.recentEvents || []).slice(0, 15);
      document.getElementById('eventsContainer').innerHTML = events.length === 0
        ? '<span class="muted">No events recorded yet.</span>'
        : '<table><thead><tr><th>Time</th><th>Conversation</th><th>Pool</th><th>Outcome</th></tr></thead><tbody>' +
          events.map(e =>
            '<tr><td>' + esc(new Date(e.timestamp).toLocaleTimeString()) + '</td><td>' + esc(e.summary || e.cascadeId.slice(0, 8)) + '</td><td>' + esc(e.quotaPool) + '</td><td>' + esc(e.outcome) + (e.detail ? ' — ' + esc(e.detail) : '') + '</td></tr>'
          ).join('') + '</tbody></table>';

      if (!configDirty && state.config) {
        document.getElementById('maxConcurrentResumes').value = state.config.maxConcurrentResumes;
        document.getElementById('overflowPolicy').value = state.config.overflowPolicy;
        document.getElementById('resumeStaggerSeconds').value = state.config.resumeStaggerSeconds;
        document.getElementById('checkInterval').value = state.config.checkInterval;
        document.getElementById('weeklyCheckIntervalMinutes').value = state.config.weeklyCheckIntervalMinutes;
        document.getElementById('resumePrompt').value = state.config.resumePrompt;
        document.getElementById('notificationsEnabled').checked = !!state.config.notificationsEnabled;
        document.getElementById('debugLogging').checked = !!state.config.debugLogging;
      }
    }

    document.getElementById('configForm').addEventListener('input', () => { configDirty = true; });
    document.getElementById('configForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const payload = {
        maxConcurrentResumes: Number(document.getElementById('maxConcurrentResumes').value),
        overflowPolicy: document.getElementById('overflowPolicy').value,
        resumeStaggerSeconds: Number(document.getElementById('resumeStaggerSeconds').value),
        checkInterval: Number(document.getElementById('checkInterval').value),
        weeklyCheckIntervalMinutes: Number(document.getElementById('weeklyCheckIntervalMinutes').value),
        resumePrompt: document.getElementById('resumePrompt').value,
        notificationsEnabled: document.getElementById('notificationsEnabled').checked,
        debugLogging: document.getElementById('debugLogging').checked,
      };
      const res = await apiFetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const msg = document.getElementById('saveStatus');
      if (res.ok) {
        configDirty = false;
        msg.style.color = 'var(--ok)';
        msg.textContent = 'Saved & hot-reloaded!';
        setTimeout(() => { msg.textContent = ''; }, 2500);
        await refresh();
      } else {
        msg.style.color = 'var(--err)';
        msg.textContent = 'Save failed (HTTP ' + res.status + ')';
      }
    });

    async function refresh() {
      try {
        const res = await apiFetch('/api/state');
        if (res.ok) render(await res.json());
      } catch {}
    }

    refresh();
    setInterval(refresh, 4000);
  </script>
</body>
</html>`;
}
