import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSurgicalConfigDiff, type DiffLine } from '../src/engine/configDiff';
import type { AgentItem, ReasoningEffort } from '../src/types/pica';

export function resolveUserPath(tildePath: string, userHome?: string): string {
  const home = userHome || process.env.PICA_USER_HOME || os.homedir();
  if (tildePath.startsWith('~/')) {
    return path.join(home, tildePath.slice(2));
  }
  return tildePath;
}

function atomicWriteText(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.pica.tmp.${process.pid}.${Date.now()}`;
  const existingMode = fs.existsSync(filePath) ? fs.statSync(filePath).mode & 0o777 : undefined;
  try {
    if (existingMode === undefined) {
      fs.writeFileSync(tmpPath, content, 'utf8');
    } else {
      // Avoid exposing private configuration while the replacement is being written.
      fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
      fs.chmodSync(tmpPath, existingMode);
    }
    fs.renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Preserve the original write or rename error.
    }
    throw error;
  }
}

function commandExists(bin: string): boolean {
  try {
    execFileSync('which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const AGENT_BINARIES: Record<string, string> = {
  'claude-code': 'claude',
  codex: 'codex',
  'gemini-cli': 'gemini',
  opencode: 'opencode',
  'cursor-cli': 'cursor',
  'copilot-cli': 'gh',
  goose: 'goose',
  cline: 'cline',
  zed: 'zed',
  'antigravity-cli': 'agy',
};

export function scanInstalledAgents(
  agents: AgentItem[],
  userHome?: string
): AgentItem[] {
  return agents.map((agent) => {
    const absCfg = resolveUserPath(agent.configPath, userHome);
    const hasConfig = fs.existsSync(absCfg);
    const hasBin = AGENT_BINARIES[agent.id]
      ? commandExists(AGENT_BINARIES[agent.id])
      : false;
    const installed = hasConfig || hasBin;

    let currentModel = agent.currentModel;
    if (hasConfig) {
      try {
        const raw = fs.readFileSync(absCfg, 'utf8');
        if (agent.configFormat === 'json') {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (typeof parsed.model === 'string' && parsed.model.trim()) {
            currentModel = parsed.model.trim();
          }
        } else if (agent.configFormat === 'toml') {
          const m = raw.match(/^\s*model\s*=\s*"([^"]+)"/m);
          if (m?.[1]) currentModel = m[1];
        } else if (agent.configFormat === 'yaml') {
          const m = raw.match(/^\s*model\s*:\s*([^\s#]+)/m);
          if (m?.[1]) currentModel = m[1];
        }
      } catch {
        // leave currentModel untouched if user config has comments or non-standard JSON
      }
    }

    return {
      ...agent,
      installed,
      currentModel,
    };
  });
}

function ensureBackup(absCfg: string, agentId: string, backupsDir: string): void {
  if (!fs.existsSync(absCfg)) return;
  fs.mkdirSync(backupsDir, { recursive: true });
  const ext = path.extname(absCfg) || '.txt';
  const backupPath = path.join(backupsDir, `${agentId}.orig${ext}`);
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(absCfg, backupPath);
  }
}

const TOML_START = '# >>> pica:begin';
const TOML_END = '# <<< pica:end';

function stripManagedBlock(text: string): string {
  const regex = new RegExp(`\\n?${TOML_START}[\\s\\S]*?${TOML_END}\\n?`, 'g');
  return text.replace(regex, '\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

function computeNextConfigText(
  agent: AgentItem,
  modelSlug: string,
  reasoningEffort: ReasoningEffort,
  gatewayPort: number,
  existingText: string | null
): string {
  const isNative = modelSlug === agent.nativeModel;
  const baseUrl = `http://127.0.0.1:${gatewayPort}`;

  if (agent.configFormat === 'json') {
    let obj: Record<string, unknown> = {};
    if (existingText) {
      try {
        obj = JSON.parse(existingText) as Record<string, unknown>;
      } catch {
        obj = {};
      }
    }
    obj.model = modelSlug;
    obj.reasoningEffort = reasoningEffort;

    const envKey =
      agent.protocol === 'anthropic-messages'
        ? 'ANTHROPIC_BASE_URL'
        : agent.protocol === 'google-gemini'
          ? 'GOOGLE_GEMINI_BASE_URL'
          : 'OPENAI_BASE_URL';
    const apiKeyEnv =
      agent.protocol === 'anthropic-messages'
        ? 'ANTHROPIC_API_KEY'
        : agent.protocol === 'google-gemini'
          ? 'GEMINI_API_KEY'
          : 'OPENAI_API_KEY';

    const existingEnv =
      obj.env && typeof obj.env === 'object'
        ? { ...(obj.env as Record<string, unknown>) }
        : {};

    if (isNative) {
      delete existingEnv[envKey];
      delete existingEnv[apiKeyEnv];
      delete existingEnv.PICA_MANAGED;
      if (Object.keys(existingEnv).length === 0) {
        delete obj.env;
      } else {
        obj.env = existingEnv;
      }
    } else {
      existingEnv[envKey] =
        agent.protocol === 'openai-chat' ? `${baseUrl}/v1` : baseUrl;
      existingEnv[apiKeyEnv] = 'pica';
      existingEnv.PICA_MANAGED = '1';
      obj.env = existingEnv;
    }
    return `${JSON.stringify(obj, null, 2)}\n`;
  }

  if (agent.configFormat === 'toml') {
    let base = existingText ? stripManagedBlock(existingText) : '';
    if (/^\s*model\s*=/m.test(base)) {
      base = base.replace(/^\s*model\s*=.*$/m, () => `model = "${modelSlug}"`);
    } else {
      base = `model = "${modelSlug}"\n${base}`;
    }

    if (/^\s*model_reasoning_effort\s*=/m.test(base)) {
      base = base.replace(
        /^\s*model_reasoning_effort\s*=.*$/m,
        () => `model_reasoning_effort = "${reasoningEffort}"`
      );
    } else {
      base = `${base.trimEnd()}\nmodel_reasoning_effort = "${reasoningEffort}"\n`;
    }

    if (isNative) return `${base.trimEnd()}\n`;

    const managed = [
      '',
      TOML_START,
      'model_provider = "pica"',
      '[model_providers.pica]',
      'name = "Pica Local Gateway"',
      `base_url = "${baseUrl}/v1"`,
      'wire_api = "responses"',
      'env_key = "PICA_GATEWAY_KEY"',
      TOML_END,
      '',
    ].join('\n');
    return `${base.trimEnd()}\n${managed}`;
  }

  // YAML format
  let base = existingText ? stripManagedBlock(existingText) : '';
  if (/^\s*model\s*:/m.test(base)) {
    base = base.replace(/^\s*model\s*:.*$/m, () => `model: ${modelSlug}`);
  } else {
    base = `model: ${modelSlug}\n${base}`;
  }
  if (isNative) return `${base.trimEnd()}\n`;

  const managedYaml = [
    '',
    TOML_START,
    `base_url: ${baseUrl}/v1`,
    `reasoning_effort: ${reasoningEffort}`,
    'pica_managed: true',
    TOML_END,
    '',
  ].join('\n');
  return `${base.trimEnd()}\n${managedYaml}`;
}

export function applyAgentModelOnDisk(
  agent: AgentItem,
  modelSlug: string,
  reasoningEffort: ReasoningEffort,
  gatewayPort: number,
  backupsDir: string,
  userHome?: string
): { filePath: string; written: string } {
  const absCfg = resolveUserPath(agent.configPath, userHome);
  ensureBackup(absCfg, agent.id, backupsDir);
  const existing = fs.existsSync(absCfg) ? fs.readFileSync(absCfg, 'utf8') : null;
  const nextText = computeNextConfigText(
    agent,
    modelSlug,
    reasoningEffort,
    gatewayPort,
    existing
  );
  atomicWriteText(absCfg, nextText);
  return { filePath: absCfg, written: nextText };
}

export function restoreAgentConfigOnDisk(
  agent: AgentItem,
  backupsDir: string,
  userHome?: string
): { filePath: string; restoredFromBackup: boolean } {
  const absCfg = resolveUserPath(agent.configPath, userHome);
  const ext = path.extname(absCfg) || '.txt';
  const backupPath = path.join(backupsDir, `${agent.id}.orig${ext}`);
  if (fs.existsSync(backupPath)) {
    const orig = fs.readFileSync(backupPath, 'utf8');
    atomicWriteText(absCfg, orig);
    return { filePath: absCfg, restoredFromBackup: true };
  }
  if (fs.existsSync(absCfg)) {
    const existing = fs.readFileSync(absCfg, 'utf8');
    const clean = computeNextConfigText(
      agent,
      agent.nativeModel,
      agent.reasoningEffort,
      3425,
      existing
    );
    atomicWriteText(absCfg, clean);
  }
  return { filePath: absCfg, restoredFromBackup: false };
}

export function getRealAgentDiff(
  agent: AgentItem,
  gatewayPort: number,
  userHome?: string
): { onDisk: boolean; lines: DiffLine[] } {
  const absCfg = resolveUserPath(agent.configPath, userHome);
  if (!fs.existsSync(absCfg)) {
    return {
      onDisk: false,
      lines: generateSurgicalConfigDiff(agent, gatewayPort),
    };
  }
  const currentText = fs.readFileSync(absCfg, 'utf8');
  const nextText = computeNextConfigText(
    agent,
    agent.currentModel,
    agent.reasoningEffort,
    gatewayPort,
    currentText
  );

  const curLines = currentText.trimEnd().split('\n');
  const nextLines = nextText.trimEnd().split('\n');
  const lines: DiffLine[] = [
    { type: 'comment', text: `// 真实本机文件：${absCfg}` },
  ];

  const maxLen = Math.max(curLines.length, nextLines.length);
  for (let i = 0; i < maxLen; i++) {
    const a = curLines[i];
    const b = nextLines[i];
    if (a === b && a !== undefined) {
      lines.push({ type: 'ctx', text: a });
    } else {
      if (a !== undefined) lines.push({ type: 'del', text: `- ${a}` });
      if (b !== undefined) lines.push({ type: 'add', text: `+ ${b}` });
    }
  }
  return { onDisk: true, lines };
}
