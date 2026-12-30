import { exec } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as https from 'https';
import * as http from 'http';
import { DetectedProcess, HostKind } from './types';

export { DetectedProcess, HostKind };

export function inferHostKindFromCommandLine(commandLine: string): {
  hostKind: HostKind;
  appDataDir?: string;
  subclientType?: string;
} {
  const appDataDirMatch = commandLine.match(/--app_data_dir(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))/);
  const appDataDir = (appDataDirMatch?.[1] || appDataDirMatch?.[2] || appDataDirMatch?.[3] || '').trim() || undefined;

  const subclientMatch = commandLine.match(/--subclient_type(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))/);
  const subclientType = (subclientMatch?.[1] || subclientMatch?.[2] || subclientMatch?.[3] || '').trim() || undefined;

  const normAppData = (appDataDir || '').toLowerCase();
  const normSubclient = (subclientType || '').toLowerCase();

  if (normAppData === 'antigravity-ide' || /Antigravity IDE\.app/i.test(commandLine)) {
    return { hostKind: 'ide', appDataDir, subclientType };
  }
  if (
    (normAppData === 'antigravity' && (normSubclient === 'hub' || /--standalone\b/.test(commandLine))) ||
    /\/Antigravity\.app\//i.test(commandLine)
  ) {
    return { hostKind: 'app', appDataDir, subclientType };
  }
  if (/(?:^|\s)--hub(?:=|\s|$)|--hub-port(?:=|\s+)/.test(commandLine)) {
    return { hostKind: 'cli', appDataDir, subclientType };
  }
  if (normSubclient === 'ide' || /--extension_server_port\b/.test(commandLine)) {
    return { hostKind: 'ide', appDataDir, subclientType };
  }
  return { hostKind: 'unknown', appDataDir, subclientType };
}

export function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM means the process exists but belongs to another user
    return err?.code === 'EPERM';
  }
}

export interface DiscoverHubFilesOptions {
  daemonDir?: string;
  isPidAlive?: (pid: number) => boolean;
}

export function discoverHubProcessesFromFiles(options?: DiscoverHubFilesOptions): DetectedProcess[] {
  const daemonDir = options?.daemonDir ?? path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
  const isPidAlive = options?.isPidAlive ?? defaultIsPidAlive;
  const results: DetectedProcess[] = [];

  try {
    if (!fs.existsSync(daemonDir)) {
      return results;
    }
    const entries = fs.readdirSync(daemonDir);
    const seenPids = new Set<number>();

    for (const entry of entries) {
      if (!/^hub_\d+\.json$/i.test(entry)) {
        continue;
      }
      const fullPath = path.join(daemonDir, entry);
      try {
        const raw = fs.readFileSync(fullPath, 'utf8');
        const parsed = JSON.parse(raw);
        const pid = Number(parsed?.pid);
        const csrfToken = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken.trim() : '';
        const httpPort = Number(parsed?.httpPort) || 0;
        const httpsPort = Number(parsed?.httpsPort) || 0;

        if (!pid || !csrfToken || (httpPort <= 0 && httpsPort <= 0)) {
          continue;
        }
        if (seenPids.has(pid) || !isPidAlive(pid)) {
          continue;
        }
        seenPids.add(pid);

        const ports: number[] = [];
        if (httpsPort > 0) ports.push(httpsPort);
        if (httpPort > 0 && !ports.includes(httpPort)) ports.push(httpPort);

        results.push({
          pid,
          csrfToken,
          extensionServerPort: httpPort || httpsPort,
          extensionServerCsrfToken: '',
          ports,
          hostKind: 'app',
          appDataDir: 'antigravity',
          subclientType: typeof parsed?.subclientType === 'string' ? parsed.subclientType : 'hub',
        });
      } catch {
        // Ignore malformed or unreadable discovery files
      }
    }
  } catch {
    // Ignore missing/unreadable daemon dir
  }

  return results;
}

export function parseLsofOutput(stdout: string): Map<number, number[]> {
  const map = new Map<number, number[]>();
  const lines = stdout.split('\n');
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 9 && parts[parts.length - 1] === '(LISTEN)') {
      const pid = parseInt(parts[1], 10);
      const addr = parts[parts.length - 2];
      const portMatch = addr.match(/:(\d+)$/);
      if (pid && portMatch) {
        const port = parseInt(portMatch[1], 10);
        if (!map.has(pid)) {
          map.set(pid, []);
        }
        const list = map.get(pid)!;
        if (!list.includes(port)) {
          list.push(port);
        }
      }
    }
  }
  return map;
}

export function parseNetstatOutput(stdout: string): Map<number, number[]> {
  const map = new Map<number, number[]>();
  const lines = stdout.split('\n');
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 5 && parts[0].toUpperCase() === 'TCP' && parts[3].toUpperCase() === 'LISTENING') {
      const addr = parts[1];
      const pid = parseInt(parts[4], 10);
      const portMatch = addr.match(/:(\d+)$/);
      if (pid && portMatch) {
        const port = parseInt(portMatch[1], 10);
        if (!map.has(pid)) {
          map.set(pid, []);
        }
        const list = map.get(pid)!;
        if (!list.includes(port)) {
          list.push(port);
        }
      }
    }
  }
  return map;
}

export function getListeningPortsByPid(isWindows: boolean = process.platform === 'win32'): Promise<Map<number, number[]>> {
  return new Promise((resolve) => {
    const cmd = isWindows ? 'netstat -ano -p tcp' : 'lsof -nP -iTCP -sTCP:LISTEN';
    exec(cmd, (error, stdout) => {
      if (error || !stdout) {
        resolve(new Map());
        return;
      }
      try {
        const map = isWindows ? parseNetstatOutput(stdout) : parseLsofOutput(stdout);
        resolve(map);
      } catch {
        resolve(new Map());
      }
    });
  });
}

export function extractCsrfTokenFromEnvOutput(text: string): string | undefined {
  if (!text) {
    return undefined;
  }
  const match = text.match(
    /(?:^|[\s\0])ANTIGRAVITY_SERVER_CSRF_TOKEN=(?:"([^"\0]+)"|'([^'\0]+)'|([^\s"'\0]+))/
  );
  if (!match) {
    return undefined;
  }
  const token = (match[1] || match[2] || match[3] || '').trim();
  return token || undefined;
}

export function parsePsEwwEnvOutput(stdout: string): Map<number, string> {
  const map = new Map<number, string>();
  if (!stdout) {
    return map;
  }
  const lines = stdout.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const match = trimmed.match(/^(\d+)\s+(.*)$/);
    if (!match) {
      continue;
    }
    const pid = parseInt(match[1], 10);
    const token = extractCsrfTokenFromEnvOutput(match[2]);
    if (pid > 0 && token) {
      map.set(pid, token);
    }
  }
  return map;
}

export interface FetchProcessEnvOptions {
  platform?: NodeJS.Platform;
  procRoot?: string;
  execCommand?: (cmd: string) => Promise<string>;
}

function defaultExecEnvCommand(cmd: string): Promise<string> {
  return new Promise((resolve) => {
    exec(cmd, { maxBuffer: 4 * 1024 * 1024, timeout: 3000 }, (error, stdout) => {
      if (error || !stdout) {
        resolve('');
        return;
      }
      resolve(stdout);
    });
  });
}

export async function fetchProcessEnvCsrfTokens(
  pids: number[],
  options?: FetchProcessEnvOptions
): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  const uniquePids = Array.from(new Set(pids.filter((p) => Number.isInteger(p) && p > 0)));
  if (uniquePids.length === 0) {
    return result;
  }

  const platform = options?.platform ?? process.platform;
  if (platform === 'win32') {
    return result;
  }

  const execCmd = options?.execCommand ?? defaultExecEnvCommand;
  let remainingPids = uniquePids;

  if (platform === 'linux') {
    const procRoot = options?.procRoot ?? '/proc';
    const unresolved: number[] = [];
    await Promise.all(
      uniquePids.map(async (pid) => {
        try {
          const envRaw = await fs.promises.readFile(`${procRoot}/${pid}/environ`, 'utf8');
          const token = extractCsrfTokenFromEnvOutput(envRaw);
          if (token) {
            result.set(pid, token);
          } else {
            unresolved.push(pid);
          }
        } catch {
          unresolved.push(pid);
        }
      })
    );
    remainingPids = unresolved;
  }

  if (remainingPids.length > 0) {
    const cmd = `ps eww -p ${remainingPids.join(',')} -o pid=,command=`;
    const stdout = await execCmd(cmd);
    const parsedMap = parsePsEwwEnvOutput(stdout);
    for (const [pid, token] of parsedMap.entries()) {
      result.set(pid, token);
    }
  }

  return result;
}

export function parseCandidateFromCommandLine(
  pid: number,
  commandLine: string,
  envCsrfToken?: string
): {
  pid: number;
  csrfToken: string;
  extensionServerPort: number;
  extensionServerCsrfToken: string;
  workspaceId?: string;
  workspacePaths?: string[];
  hubPort?: number;
  hostKind: HostKind;
  appDataDir?: string;
  subclientType?: string;
} | null {
  const csrfTokenMatch = commandLine.match(/--csrf_token(?:=|\s+)([^\s"']+)/);
  const resolvedCsrfToken =
    csrfTokenMatch?.[1] ||
    (envCsrfToken && envCsrfToken.trim() ? envCsrfToken.trim() : undefined) ||
    extractCsrfTokenFromEnvOutput(commandLine);

  if (!resolvedCsrfToken) {
    return null;
  }

  const extPortMatch = commandLine.match(/--extension_server_port(?:=|\s+)(\d+)/);
  const hubPortMatch = commandLine.match(/--hub-port(?:=|\s+)(\d+)/);
  const extCsrfMatch = commandLine.match(/--extension_server_csrf_token(?:=|\s+)([^\s"']+)/);
  const workspaceIdMatch = commandLine.match(/--workspace_id(?:=|\s+)([^\s"']+)/);

  const workspacePaths: string[] = [];
  const addDirRegex = /--add-dir(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))/g;
  let addDirMatch: RegExpExecArray | null;
  while ((addDirMatch = addDirRegex.exec(commandLine)) !== null) {
    const rawDir = (addDirMatch[1] || addDirMatch[2] || addDirMatch[3] || '').trim();
    if (rawDir && !workspacePaths.includes(rawDir)) {
      workspacePaths.push(rawDir);
    }
  }

  const hubPort = hubPortMatch ? parseInt(hubPortMatch[1], 10) : undefined;
  const extPort = extPortMatch ? parseInt(extPortMatch[1], 10) : (hubPort || 0);
  const workspaceId = workspaceIdMatch
    ? workspaceIdMatch[1]
    : (workspacePaths.length > 0 ? workspacePaths[0] : undefined);
  const { hostKind, appDataDir, subclientType } = inferHostKindFromCommandLine(commandLine);

  return {
    pid,
    csrfToken: resolvedCsrfToken,
    extensionServerPort: extPort,
    extensionServerCsrfToken: extCsrfMatch ? extCsrfMatch[1] : '',
    workspaceId,
    workspacePaths: workspacePaths.length > 0 ? workspacePaths : undefined,
    hubPort,
    hostKind,
    appDataDir,
    subclientType,
  };
}

export interface DetectProcessesOptions {
  includeHubFiles?: boolean;
  daemonDir?: string;
  isPidAlive?: (pid: number) => boolean;
}

export function detectProcesses(options?: DetectProcessesOptions): Promise<DetectedProcess[]> {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const cmd = isWindows
      ? 'wmic process where "name like \'language_server%\' or name like \'agy%\'" get ProcessId, CommandLine'
      : 'ps -ax -o pid,command';

    const hubFileProcesses =
      options?.includeHubFiles === false
        ? []
        : discoverHubProcessesFromFiles({
            daemonDir: options?.daemonDir,
            isPidAlive: options?.isPidAlive,
          });

    exec(cmd, async (error, stdout) => {
      if (error) {
        resolve(hubFileProcesses);
        return;
      }

      const candidateList: NonNullable<ReturnType<typeof parseCandidateFromCommandLine>>[] = [];
      const seenPids = new Set<number>();
      const envCandidates: { pid: number; commandLine: string }[] = [];
      const lines = stdout.split('\n');

      for (const line of lines) {
        const parsed = parseProcessLine(line, isWindows);
        if (parsed) {
          const candidate = parseCandidateFromCommandLine(parsed.pid, parsed.commandLine);
          if (candidate && !seenPids.has(candidate.pid)) {
            seenPids.add(candidate.pid);
            candidateList.push(candidate);
          }
          continue;
        }

        const envParsed = parseCandidateProcessWithoutCsrf(line, isWindows);
        if (envParsed && !seenPids.has(envParsed.pid)) {
          envCandidates.push(envParsed);
        }
      }

      if (envCandidates.length > 0) {
        const envTokens = await fetchProcessEnvCsrfTokens(envCandidates.map((c) => c.pid));
        for (const envCand of envCandidates) {
          if (seenPids.has(envCand.pid)) {
            continue;
          }
          const token = envTokens.get(envCand.pid);
          if (!token) {
            continue;
          }
          const candidate = parseCandidateFromCommandLine(envCand.pid, envCand.commandLine, token);
          if (candidate) {
            seenPids.add(candidate.pid);
            candidateList.push(candidate);
          }
        }
      }

      const osPortMap = candidateList.length > 0 ? await getListeningPortsByPid(isWindows) : new Map<number, number[]>();

      const processes: DetectedProcess[] = await Promise.all(
        candidateList.map(async (candidate) => {
          const osPorts = osPortMap.get(candidate.pid) || [];
          let ports = [...osPorts];
          if (candidate.hubPort && candidate.hubPort > 0 && !ports.includes(candidate.hubPort)) {
            ports.unshift(candidate.hubPort);
          }
          if (ports.length === 0) {
            ports = await resolvePortsForCandidate(candidate.extensionServerPort, candidate.csrfToken);
          }
          const { hubPort: _hubPort, ...rest } = candidate;
          return {
            ...rest,
            ports,
          };
        })
      );

      // Merge live hub_*.json discoveries (ensures exact primary port ordering and Windows support)
      for (const hubProc of hubFileProcesses) {
        const existing = processes.find((p) => p.pid === hubProc.pid);
        if (existing) {
          existing.hostKind = 'app';
          existing.appDataDir = existing.appDataDir || hubProc.appDataDir;
          existing.subclientType = existing.subclientType || hubProc.subclientType;
          for (const p of hubProc.ports) {
            if (!existing.ports.includes(p)) {
              existing.ports.unshift(p);
            }
          }
        } else {
          processes.push(hubProc);
        }
      }

      resolve(processes);
    });
  });
}

export async function resolvePortsForCandidate(extensionServerPort: number, csrfToken: string): Promise<number[]> {
  if (!extensionServerPort || !csrfToken) {
    return [];
  }

  const base = extensionServerPort;

  const directHit = await probeHttpsPort(base, csrfToken);
  if (directHit !== null) {
    return [directHit];
  }

  const tier1: number[] = [];
  for (let offset = 1; offset <= 10; offset++) {
    tier1.push(base + offset);
  }
  for (let offset = -5; offset <= -1; offset++) {
    const p = base + offset;
    if (p > 0) {
      tier1.push(p);
    }
  }

  const tier1Found = (await Promise.all(tier1.map((p) => probeHttpsPort(p, csrfToken)))).filter(
    (p): p is number => p !== null
  );
  if (tier1Found.length > 0) {
    return tier1Found;
  }

  const tier2: number[] = [];
  for (let offset = 11; offset <= 120; offset++) {
    tier2.push(base + offset);
  }

  const chunkSize = 25;
  for (let i = 0; i < tier2.length; i += chunkSize) {
    const chunk = tier2.slice(i, i + chunkSize);
    const chunkFound = (await Promise.all(chunk.map((p) => probeHttpsPort(p, csrfToken)))).filter(
      (p): p is number => p !== null
    );
    if (chunkFound.length > 0) {
      return chunkFound;
    }
  }

  return [];
}

export function postConnectRpc(
  port: number,
  csrfToken: string,
  rpcPath: string,
  payload: string,
  timeoutMs: number = 2000
): Promise<{ statusCode: number; body: string } | null> {
  return new Promise((resolve) => {
    const requestOptions: https.RequestOptions = {
      hostname: '127.0.0.1',
      port,
      path: rpcPath,
      method: 'POST',
      rejectUnauthorized: false,
      agent: false,
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'X-Codeium-Csrf-Token': csrfToken,
        'Content-Length': Buffer.byteLength(payload),
      },
      timeout: timeoutMs,
    };

    const tryHttpFallback = () => {
      try {
        const httpReq = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: rpcPath,
            method: 'POST',
            agent: false,
            headers: requestOptions.headers,
            timeout: timeoutMs,
          },
          (res) => {
            let data = '';
            res.on('data', (c) => {
              data += c;
            });
            res.on('end', () => {
              resolve({ statusCode: res.statusCode || 0, body: data });
            });
          }
        );
        httpReq.on('error', () => resolve(null));
        httpReq.on('timeout', () => {
          httpReq.destroy();
          resolve(null);
        });
        httpReq.write(payload);
        httpReq.end();
      } catch {
        resolve(null);
      }
    };

    const req = https.request(requestOptions, (res) => {
      let data = '';
      res.on('data', (c) => {
        data += c;
      });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode || 0, body: data });
      });
    });

    req.on('error', () => {
      tryHttpFallback();
    });

    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });

    req.write(payload);
    req.end();
  });
}

export async function probeHttpsPort(port: number, csrfToken: string): Promise<number | null> {
  const payload = JSON.stringify({
    metadata: {
      ideName: 'antigravity',
      extensionName: 'antigravity',
      locale: 'en',
    },
  });

  const res = await postConnectRpc(
    port,
    csrfToken,
    '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    payload,
    250
  );
  if (res && res.statusCode === 200) {
    return port;
  }
  return null;
}

function extractPidAndCommandLine(line: string, isWindows: boolean): { pid: number; commandLine: string } | null {
  let pid: number | undefined;
  let commandLine = line;

  if (isWindows) {
    const match = line.trim().match(/^(.*?)\s+(\d+)$/);
    if (match) {
      commandLine = match[1];
      pid = parseInt(match[2], 10);
    }
  } else {
    const match = line.trim().match(/^(\d+)\s+(.*)$/);
    if (match) {
      pid = parseInt(match[1], 10);
      commandLine = match[2];
    }
  }

  if (!pid) {
    return null;
  }

  return { pid, commandLine };
}

export function parseProcessLine(line: string, isWindows: boolean): { pid: number; commandLine: string } | null {
  if (!line.includes('--csrf_token')) {
    return null;
  }

  const isLegacyLanguageServer = line.includes('language_server');
  const isAgyHub = line.includes('--hub') || /(?:^|[/\\]|\s)agy(?:\.exe)?(?:\s|$)/i.test(line);
  if (!isLegacyLanguageServer && !isAgyHub) {
    return null;
  }

  return extractPidAndCommandLine(line, isWindows);
}

export function parseCandidateProcessWithoutCsrf(
  line: string,
  isWindows: boolean
): { pid: number; commandLine: string } | null {
  if (line.includes('--csrf_token')) {
    return null;
  }

  const parsed = extractPidAndCommandLine(line, isWindows);
  if (!parsed) {
    return null;
  }

  const cmdTrimmed = parsed.commandLine.trim();
  if (/^(?:[/\\]\S+[/\\])?(?:ps|grep|egrep|fgrep|rg|lsof)\b/i.test(cmdTrimmed)) {
    return null;
  }

  const isLegacyLanguageServer = /(?:^|[/\\]|["']|\s)language_server[^\s"']*/i.test(cmdTrimmed);
  const hasHubFlag = /(?:^|\s)--hub(?:=|\s|$)|--hub-port(?:=|\s+)/.test(cmdTrimmed);
  const isAgyBinary = /(?:^|[/\\]|["']|\s)agy(?:\.exe)?(?:["']|\s|$)/i.test(cmdTrimmed);
  const isAgyHub = hasHubFlag && (isAgyBinary || cmdTrimmed.includes('--hub-port'));

  if (!isLegacyLanguageServer && !isAgyHub) {
    return null;
  }

  return parsed;
}

export function hasProcessOpenFileInWorkspace(pid: number, workspaceFsPath?: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!workspaceFsPath || !pid || pid <= 0) {
      resolve(false);
      return;
    }

    if (process.platform === 'win32') {
      resolve(false);
      return;
    }

    const normWorkspace = workspaceFsPath.replace(/[/\\]+$/, '');
    exec(`lsof -p ${pid} -Fn 2>/dev/null`, { timeout: 1500 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(false);
        return;
      }
      const lines = stdout.split('\n');
      for (const line of lines) {
        if (line.startsWith('n/')) {
          const filePath = line.substring(1);
          if (filePath.startsWith(normWorkspace) || filePath.includes(normWorkspace)) {
            resolve(true);
            return;
          }
        }
      }
      resolve(false);
    });
  });
}
