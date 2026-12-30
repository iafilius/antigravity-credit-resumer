import * as http from 'http';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import {
  DetectedProcess,
  PluginStateSnapshot,
  ResumerConfig,
} from '../core/types';
import {
  discoverHubProcessesFromFiles,
  postConnectRpc,
} from '../core/process-detector';
import { queryCreditStatusForProcess } from '../core/credit-monitor';
import { resolveRootConversationModelFromDisk } from '../core/transcript-resolver';
import { acquireResumeClaim } from '../core/claim-ledger';
import {
  getDefaultStateBaseDir,
  loadResumerConfig,
  saveResumerConfig,
  writePluginState,
} from '../core/state-store';
import { HubResumerEngine } from '../core/hub-resumer-engine';
import { renderDashboardHtml } from './dashboard-html';

export const PLUGIN_VERSION = '0.9.0';

export function resolveHubTargetFromEnvOrFiles(
  env: NodeJS.ProcessEnv = process.env,
  daemonDir?: string
): DetectedProcess | null {
  const lsAddress = (env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrfToken = (env.ANTIGRAVITY_CSRF_TOKEN || env.ANTIGRAVITY_SERVER_CSRF_TOKEN || '').trim();

  if (lsAddress && csrfToken) {
    const portMatch = lsAddress.match(/:(\d+)(?:\/|$)/);
    const port = portMatch ? parseInt(portMatch[1], 10) : 0;
    if (port > 0) {
      let hubPid = Number(env.ANTIGRAVITY_LS_PID) || 0;
      if (!hubPid) {
        const hubFiles = discoverHubProcessesFromFiles(daemonDir ? { daemonDir } : undefined);
        const matched = hubFiles.find((h) => h.ports.includes(port)) || hubFiles[0];
        if (matched && matched.pid > 0) {
          hubPid = matched.pid;
        }
      }
      return {
        pid: hubPid,
        csrfToken,
        extensionServerPort: port,
        extensionServerCsrfToken: '',
        ports: [port],
        hostKind: 'app',
        appDataDir: 'antigravity',
        subclientType: 'hub',
      };
    }
  }

  const hubFiles = discoverHubProcessesFromFiles(daemonDir ? { daemonDir } : undefined);
  return hubFiles.length > 0 ? hubFiles[0] : null;
}

export function resolveSidecarWebPort(
  env: NodeJS.ProcessEnv = process.env,
  explicitPort?: number
): number {
  if (typeof explicitPort === 'number' && Number.isFinite(explicitPort) && explicitPort >= 0) {
    return explicitPort;
  }
  const antigravityPort = Number(env.ANTIGRAVITY_SIDECAR_WEB_PORT);
  if (Number.isInteger(antigravityPort) && antigravityPort > 0) {
    return antigravityPort;
  }
  const legacyPort = Number(env.SIDECAR_PORT);
  if (Number.isInteger(legacyPort) && legacyPort > 0) {
    return legacyPort;
  }
  return 0;
}

export function loadSidecarPreloadJs(customPath?: string): string {
  const candidates = [
    customPath,
    path.join(os.homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return fs.readFileSync(candidate, 'utf8');
      }
    } catch {
      // Ignore unreadable candidate and fall through
    }
  }

  return '/* Antigravity sidecar preload fallback (standalone mode) */\n';
}

export function sendMacNotification(title: string, message: string): void {
  if (process.platform !== 'darwin') {
    return;
  }
  const safeTitle = title.replace(/["\\]/g, ' ').slice(0, 120);
  const safeMsg = message.replace(/["\\]/g, ' ').slice(0, 300);
  try {
    execFile(
      'osascript',
      ['-e', `display notification "${safeMsg}" with title "${safeTitle}"`],
      { timeout: 3000 },
      () => {
        // Non-blocking fire-and-forget
      }
    );
  } catch {
    // Ignore notification errors
  }
}

export interface DashboardServerOptions {
  getState: () => PluginStateSnapshot;
  onConfigUpdate: (partial: Partial<ResumerConfig>) => ResumerConfig;
  onAcknowledgeAlert: () => void;
  port?: number;
  uiToken?: string;
  preloadJs?: string;
}

function isAuthorizedSidecarRequest(
  req: http.IncomingMessage,
  parsedUrl: URL,
  expectedToken?: string
): boolean {
  if (!expectedToken) {
    return true;
  }
  const headerVal = req.headers['x-sidecar-token'];
  const providedHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const provided = providedHeader || parsedUrl.searchParams.get('token');
  return provided === expectedToken;
}

export function createDashboardServer(options: DashboardServerOptions): http.Server {
  const preloadJs = options.preloadJs ?? loadSidecarPreloadJs();

  return http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const urlPath = parsedUrl.pathname;

    if (req.method === 'GET' && urlPath === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(preloadJs);
      return;
    }

    if (req.method !== 'GET' && !isAuthorizedSidecarRequest(req, parsedUrl, options.uiToken)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }

    if (req.method === 'GET' && (urlPath === '/' || urlPath === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderDashboardHtml());
      return;
    }

    if (req.method === 'GET' && urlPath === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, version: PLUGIN_VERSION }));
      return;
    }

    if (req.method === 'GET' && urlPath === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(options.getState()));
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/alerts/ack') {
      options.onAcknowledgeAlert();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/config') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 64 * 1024) {
          req.destroy();
        }
      });
      req.on('end', () => {
        try {
          const parsed = body ? JSON.parse(body) : {};
          const updated = options.onConfigUpdate(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(updated));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid JSON config payload' }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });
}

function appendSidecarLog(baseDir: string, level: string, message: string): void {
  try {
    const logsDir = path.join(baseDir, 'logs');
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}\n`;
    fs.appendFileSync(path.join(logsDir, 'sidecar.log'), line, 'utf8');
  } catch {
    // Fail-safe logging
  }
}

export interface StartSidecarOptions {
  baseDir?: string;
  dashboardPort?: number;
  env?: NodeJS.ProcessEnv;
}

export async function startSidecar(options?: StartSidecarOptions): Promise<{
  stop: () => Promise<void>;
  dashboardUrl: string;
}> {
  const baseDir = options?.baseDir ?? getDefaultStateBaseDir();
  const env = options?.env ?? process.env;
  let currentHub: DetectedProcess | null = resolveHubTargetFromEnvOrFiles(env);
  let currentConfig = loadResumerConfig(baseDir);
  let dashboardUrl = '';
  let nextPollAt: string | undefined;
  let operationalOverride: PluginStateSnapshot['operationalState'] | undefined = 'INITIALIZING';
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const log = (level: 'info' | 'warn' | 'error' | 'debug', msg: string) => {
    if (level === 'debug' && !currentConfig.debugLogging) {
      return;
    }
    appendSidecarLog(baseDir, level, msg);
  };

  const engine = new HubResumerEngine(
    {
      fetchTrajectories: async () => {
        if (!currentHub) return null;
        const payload = JSON.stringify({
          metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' },
        });
        for (const port of currentHub.ports) {
          const res = await postConnectRpc(
            port,
            currentHub.csrfToken,
            '/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories',
            payload,
            3000
          );
          if (res && res.statusCode === 200 && res.body) {
            try {
              const parsed = JSON.parse(res.body);
              return parsed?.trajectorySummaries || parsed || null;
            } catch {
              return null;
            }
          }
        }
        return null;
      },
      sendCascadeMessage: async (cascadeId, prompt, modelId) => {
        if (!currentHub) {
          return { ok: false, error: 'No Hub process connected' };
        }
        const modernPayload = JSON.stringify({
          cascadeId,
          items: [{ text: prompt }],
          ...(modelId ? { cascadeConfig: { plannerConfig: { planModel: modelId } } } : {}),
          metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' },
        });
        for (const port of currentHub.ports) {
          const res = await postConnectRpc(
            port,
            currentHub.csrfToken,
            '/exa.language_server_pb.LanguageServerService/SendUserCascadeMessage',
            modernPayload,
            4000
          );
          if (res && res.statusCode === 200) {
            return { ok: true };
          }
          if (res && (res.statusCode === 429 || /RESOURCE_EXHAUSTED|quota/i.test(res.body || ''))) {
            return { ok: false, quotaExhausted: true, error: `HTTP ${res.statusCode}` };
          }
        }
        return { ok: false, error: 'SendUserCascadeMessage failed on all Hub ports' };
      },
      resolveConversationModel: (cascadeId) => resolveRootConversationModelFromDisk(cascadeId),
      acquireClaim: (cascadeId, windowKey) =>
        acquireResumeClaim(cascadeId, windowKey, { host: 'app-sidecar', pid: process.pid }),
      onLog: log,
      onOverflowAlert: (alert) => {
        log('warn', `[OVERFLOW ALERT] ${alert.message}`);
        if (currentConfig.notificationsEnabled) {
          sendMacNotification('AGY Credit Resumer — Safety Fuse Alert', alert.message);
        }
      },
      onResumeBatchComplete: (events) => {
        const succeeded = events.filter((e) => e.outcome === 'success').length;
        if (succeeded > 0 && currentConfig.notificationsEnabled) {
          sendMacNotification(
            'AGY Credit Resumer',
            `Resumed ${succeeded} interrupted conversation${succeeded === 1 ? '' : 's'} after quota refill.`
          );
        }
      },
    }
  );

  const buildSnapshot = (): PluginStateSnapshot =>
    engine.getStateSnapshot({
      version: PLUGIN_VERSION,
      pid: process.pid,
      hostKind: 'app',
      hubPid: currentHub?.pid,
      hubPort: currentHub?.ports[0],
      dashboardUrl,
      nextPollAt,
      operationalStateOverride: operationalOverride,
    });

  const persistSnapshot = () => {
    try {
      writePluginState(buildSnapshot(), baseDir);
    } catch (err: any) {
      log('error', `Failed to persist state.json: ${err?.message || err}`);
    }
  };

  const uiToken = (env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '').trim() || undefined;
  const server = createDashboardServer({
    getState: buildSnapshot,
    onConfigUpdate: (partial) => {
      currentConfig = saveResumerConfig(partial, baseDir);
      persistSnapshot();
      return currentConfig;
    },
    onAcknowledgeAlert: () => {
      engine.acknowledgeOverflowAlert();
      persistSnapshot();
    },
    uiToken,
  });

  const listenPort = resolveSidecarWebPort(env, options?.dashboardPort);
  await new Promise<void>((resolve) => {
    server.listen(listenPort, '127.0.0.1', () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : listenPort;
      dashboardUrl = `http://127.0.0.1:${boundPort}`;
      resolve();
    });
  });

  log('info', `Antigravity Credit Resumer Sidecar v${PLUGIN_VERSION} started (Dashboard: ${dashboardUrl})`);
  console.log(`[sidecar] listening on 127.0.0.1:${new URL(dashboardUrl).port}`);

  const runTick = async () => {
    if (stopped) return;
    currentConfig = loadResumerConfig(baseDir);

    if (!currentHub) {
      currentHub = resolveHubTargetFromEnvOrFiles(env);
    }

    if (!currentHub) {
      operationalOverride = 'API_DARK';
      log('warn', 'No live Antigravity.app Hub endpoint found; retrying next tick.');
    } else {
      const credits = await queryCreditStatusForProcess(currentHub, {
        includeQuotaSummary: true,
        forceRefreshQuotaSummary: true,
      });

      if (!credits) {
        operationalOverride = 'API_DARK';
        // Force rediscovery on next tick in case Hub restarted on a new port
        currentHub = resolveHubTargetFromEnvOrFiles(env);
        log('warn', 'Hub credit query failed (API_DARK); will retry.');
      } else if (credits.schemaDriftReason) {
        operationalOverride = 'SCHEMA_DRIFT';
        log('error', `Schema drift detected: ${credits.schemaDriftReason}`);
      } else {
        operationalOverride = undefined;
        await engine.processTick(credits, currentConfig);
      }
    }

    const intervalSeconds = engine.shouldUseWeeklyPolling()
      ? currentConfig.weeklyCheckIntervalMinutes * 60
      : currentConfig.checkInterval;
    nextPollAt = new Date(Date.now() + intervalSeconds * 1000).toISOString();
    persistSnapshot();

    if (!stopped) {
      timer = setTimeout(runTick, intervalSeconds * 1000);
    }
  };

  persistSnapshot();
  void runTick();

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    log('info', 'Sidecar stopped cleanly.');
  };

  return { stop, dashboardUrl };
}

if (require.main === module) {
  let activeStop: (() => Promise<void>) | undefined;
  startSidecar()
    .then(({ stop }) => {
      activeStop = stop;
    })
    .catch((err) => {
      console.error('Failed to start Antigravity Credit Resumer Sidecar:', err);
      process.exit(1);
    });

  const handleSignal = () => {
    if (activeStop) {
      activeStop().finally(() => process.exit(0));
    } else {
      process.exit(0);
    }
  };
  process.on('SIGTERM', handleSignal);
  process.on('SIGINT', handleSignal);
}
