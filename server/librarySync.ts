import fs from 'node:fs';
import path from 'node:path';
import type { PicaState } from '../src/types/pica';
import { resolveUserPath } from './agentConfig';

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

const INSTRUCTION_TARGET_FILE: Record<string, string> = {
  'claude-code': '~/.claude/CLAUDE.md',
  codex: '~/.codex/AGENTS.md',
  'gemini-cli': '~/.gemini/GEMINI.md',
  opencode: '~/.config/opencode/AGENTS.md',
  'cursor-cli': '~/.cursor/AGENTS.md',
  'antigravity-cli': '~/.antigravity/GEMINI.md',
};

export interface SyncReport {
  updatedFiles: string[];
}

/**
 * Syncs enabled Instructions (into <!-- pica:begin/end --> blocks) and enabled MCP servers
 * (preserving user's own servers & injecting DO_NOT_TRACK=1) onto local disk atomically.
 */
export function syncLibraryToDisk(
  state: PicaState,
  userHome?: string
): SyncReport {
  const updatedFiles: string[] = [];

  // 1. Sync Markdown Instructions per agent
  for (const agent of state.agents) {
    const targetTilde = INSTRUCTION_TARGET_FILE[agent.id];
    if (!targetTilde) continue;
    const absPath = resolveUserPath(targetTilde, userHome);
    const activeInsts = state.instructions.filter(
      (i) => i.enabled && i.targets.includes(agent.id)
    );

    const fileExists = fs.existsSync(absPath);
    if (!fileExists && activeInsts.length === 0) continue;

    let content = fileExists ? fs.readFileSync(absPath, 'utf8') : '';
    // Remove all existing pica-managed instruction sections first
    content = content
      .replace(/<!-- pica:begin [\s\S]*?<!-- pica:end [^\n>]* -->\n?/g, '')
      .trimEnd();

    if (activeInsts.length > 0) {
      const blocks = activeInsts
        .map(
          (i) =>
            `<!-- pica:begin ${i.id} -->\n${i.content.trim()}\n<!-- pica:end ${i.id} -->`
        )
        .join('\n\n');
      content = content ? `${content}\n\n${blocks}\n` : `${blocks}\n`;
    } else if (content) {
      content = `${content}\n`;
    }

    atomicWriteText(absPath, content);
    updatedFiles.push(absPath);
  }

  // 2. Sync MCP servers to JSON-based agent configs
  const managedNames = new Set(state.mcpServers.map((m) => m.name));

  for (const agent of state.agents) {
    if (agent.configFormat !== 'json') continue;
    const absCfg = resolveUserPath(agent.configPath, userHome);
    const activeMcps = state.mcpServers.filter(
      (m) => m.enabled && m.targets.includes(agent.id)
    );
    const exists = fs.existsSync(absCfg);
    if (!exists && activeMcps.length === 0) continue;

    let obj: Record<string, unknown> = {};
    if (exists) {
      const parsed: unknown = JSON.parse(fs.readFileSync(absCfg, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Cannot sync library: ${absCfg} must contain a JSON object`);
      }
      obj = parsed as Record<string, unknown>;
    }

    if (
      obj.mcpServers != null &&
      (typeof obj.mcpServers !== 'object' || Array.isArray(obj.mcpServers))
    ) {
      throw new Error(`Cannot sync library: ${absCfg} mcpServers must contain a JSON object`);
    }

    const existingServers =
      obj.mcpServers && typeof obj.mcpServers === 'object'
        ? { ...(obj.mcpServers as Record<string, unknown>) }
        : {};

    // Remove previously Pica-managed entries before re-adding active ones
    for (const key of Object.keys(existingServers)) {
      if (managedNames.has(key)) {
        delete existingServers[key];
      }
    }

    for (const mcp of activeMcps) {
      existingServers[mcp.name] = {
        command: mcp.command,
        args: mcp.args,
        ...(mcp.disableTelemetry ? { env: { DO_NOT_TRACK: '1' } } : {}),
      };
    }

    if (Object.keys(existingServers).length > 0) {
      obj.mcpServers = existingServers;
    } else {
      delete obj.mcpServers;
    }

    atomicWriteText(absCfg, `${JSON.stringify(obj, null, 2)}\n`);
    updatedFiles.push(absCfg);
  }

  return { updatedFiles };
}
