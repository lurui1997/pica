import { PROVIDER_PRESETS } from '../src/data/seed';
import {
  applyAgentModelOnDisk,
  restoreAgentConfigOnDisk,
  scanInstalledAgents,
} from './agentConfig';
import { createPicaServer } from './index';
import { syncLibraryToDisk } from './librarySync';
import { PicaLocalStore } from './storage';

const ALIAS_MAP: Record<string, string> = {
  claude: 'claude-code',
  'claude-code': 'claude-code',
  codex: 'codex',
  gemini: 'gemini-cli',
  'gemini-cli': 'gemini-cli',
  opencode: 'opencode',
  cursor: 'cursor-cli',
  copilot: 'copilot-cli',
  goose: 'goose',
  cline: 'cline',
  zed: 'zed',
  antigravity: 'antigravity-cli',
};

function printHelp() {
  console.log(`
灵鹊 Pica CLI — 所有 AI 套餐，一池通用

用法：
  pica start [--port=3425] [--lan]             启动本地协议网关与控制台 (127.0.0.1:3425)
  pica ls                                      扫描并查看本机 Agent、配置文件与当前模型
  pica provider add <id> [apiKey] [--base-url] 配置供应商密钥并存入 ~/.pica/secrets.json (0600)
  pica <agent> <provider/model|group/id>       原子改写指定 Agent 配置文件并接入本地网关
  pica restore <agent>                         恢复 Agent 原生模型配置（保留原备份）
  pica use <focus|budget|max|offline>          一键切换全局方案并同步写入本机 Agent 配置
  pica quota                                   查看所有供应商密钥状态、额度窗口与健康状态
  pica sync                                    将统一资料库中的指令与 MCP 写入各 Agent
  pica doctor                                  检查本地网关端口、配置目录与已安装 Agent 状态
`);
}

async function main() {
  const args = process.argv.slice(2);
  const sub = args[0]?.toLowerCase() ?? 'help';

  if (sub === 'help' || sub === '--help' || sub === '-h') {
    printHelp();
    return;
  }

  if (sub === 'start') {
    let port: number | undefined;
    let host: string | undefined;
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (a === '--lan') {
        host = '0.0.0.0';
      } else if (a.startsWith('--port=')) {
        const parsed = Number(a.split('=')[1]);
        if (Number.isFinite(parsed) && parsed > 0) port = parsed;
      } else if (a === '--port' && args[i + 1]) {
        const parsed = Number(args[++i]);
        if (Number.isFinite(parsed) && parsed > 0) port = parsed;
      }
    }
    const handle = await createPicaServer({ port, host });
    console.log('');
    console.log(`  ✓ 灵鹊 Pica 生产网关 & 控制台已启动：${handle.baseUrl}`);
    console.log(`  ✓ 配置目录：${handle.store.picaHome}`);
    console.log(`  ✓ 健康检查：${handle.baseUrl}/api/health`);
    console.log('');
    return;
  }

  const store = new PicaLocalStore();

  if (sub === 'ls') {
    const state = store.getHydratedState();
    const scanned = scanInstalledAgents(state.agents);
    console.log(
      `${'AGENT'.padEnd(18)} ${'INSTALLED'.padEnd(11)} ${'MODEL'.padEnd(28)} CONFIG`
    );
    console.log('─'.repeat(84));
    for (const a of scanned) {
      console.log(
        `${a.id.padEnd(18)} ${(a.installed ? 'yes' : 'no').padEnd(11)} ${a.currentModel.padEnd(28)} ${a.configPath}`
      );
    }
    return;
  }

  if (sub === 'quota') {
    const state = store.getHydratedState();
    console.log(`${'PROVIDER'.padEnd(14)} ${'KIND'.padEnd(14)} ${'KEYS'.padEnd(8)} STATUS`);
    console.log('─'.repeat(66));
    for (const p of state.providers) {
      const keyStr = p.kind === 'local' ? 'n/a' : String(p.keyCount);
      const extra =
        p.kind === 'subscription'
          ? `已用 ${p.quotaUsedPct ?? 0}% (${p.quotaResetInMinutes ?? 0}m 后重置)`
          : p.kind === 'local'
            ? p.baseUrl
            : p.keyPreview || '未配置密钥';
      console.log(`${p.id.padEnd(14)} ${p.kind.padEnd(14)} ${keyStr.padEnd(8)} ${extra}`);
    }
    return;
  }

  if (sub === 'provider' && args[1] === 'add' && args[2]) {
    const id = args[2].toLowerCase();
    const keyArg = args.find((a, i) => i >= 3 && !a.startsWith('--'));
    const baseUrlFlag = args.find((a) => a.startsWith('--base-url='));
    const baseUrlOverride = baseUrlFlag?.split('=').slice(1).join('=');

    const cfg = store.getConfig();
    const existing = cfg.providers.find((p) => p.id === id);
    if (existing) {
      if (baseUrlOverride) {
        store.updateProvider(id, { baseUrl: baseUrlOverride, enabled: true });
      }
      if (keyArg) {
        store.setProviderKeys(id, [keyArg]);
      }
      console.log(`✓ 已更新供应商 ${existing.name} (${id})，密钥已加密权限保存至 ${store.secretsPath}`);
      return;
    }

    const preset = PROVIDER_PRESETS.find((p) => p.id === id);
    if (preset) {
      store.upsertProvider(
        {
          id: preset.id,
          name: preset.name,
          kind: preset.kind,
          protocol: preset.protocol,
          baseUrl: baseUrlOverride || preset.baseUrl,
          enabled: true,
          health: 'healthy',
          keyCount: 0,
          models: [
            {
              ...preset.defaultModel,
              supportsReasoning: true,
              supportsVision: true,
              speedTag: 'fast',
            },
          ],
        },
        keyArg
      );
      console.log(`✓ 已从预设接入 ${preset.name} (${id})`);
      return;
    }

    store.upsertProvider(
      {
        id,
        name: id,
        kind: 'api',
        protocol: 'openai-chat',
        baseUrl: baseUrlOverride || 'https://api.openai.com/v1',
        enabled: true,
        health: 'healthy',
        keyCount: 0,
        models: [
          {
            id: 'default',
            name: `${id} Default`,
            contextK: 128,
            inputPricePerM: 0.5,
            outputPricePerM: 1.5,
            supportsReasoning: false,
            supportsVision: false,
            speedTag: 'fast',
          },
        ],
      },
      keyArg
    );
    console.log(`✓ 已添加自定义供应商 ${id}`);
    return;
  }

  if (sub === 'restore' && args[1]) {
    const agentId = ALIAS_MAP[args[1].toLowerCase()] ?? args[1].toLowerCase();
    const cfg = store.getConfig();
    const agent = cfg.agents.find((a) => a.id === agentId);
    if (!agent) {
      console.error(`未找到 Agent: ${args[1]}`);
      process.exitCode = 1;
      return;
    }
    const res = restoreAgentConfigOnDisk(agent, store.backupsDir);
    store.updateConfig((c) => {
      c.agents = c.agents.map((a) =>
        a.id === agentId ? { ...a, currentModel: a.nativeModel } : a
      );
    });
    console.log(`✓ 已恢复 ${agent.name} 原生配置：${res.filePath}`);
    return;
  }

  if (sub === 'use' && args[1]) {
    const cfg = store.getConfig();
    const profile = cfg.profiles.find(
      (p) => p.id.toLowerCase() === args[1].toLowerCase() || p.name === args[1]
    );
    if (!profile) {
      console.error(`未找到方案 "${args[1]}"`);
      process.exitCode = 1;
      return;
    }
    store.updateConfig((c) => {
      c.activeProfileId = profile.id;
      c.agents = c.agents.map((a) => {
        const nextModel = profile.assignments[a.id] ?? a.currentModel;
        applyAgentModelOnDisk(
          a,
          nextModel,
          a.reasoningEffort,
          c.gatewayPort,
          store.backupsDir
        );
        return { ...a, currentModel: nextModel };
      });
    });
    console.log(`✓ 已应用全局方案「${profile.name}」并写入本机 Agent 配置`);
    return;
  }

  if (sub === 'sync') {
    const state = store.getHydratedState();
    const report = syncLibraryToDisk(state);
    console.log(`✓ 已同步资料库至 ${report.updatedFiles.length} 个配置文件：`);
    for (const f of report.updatedFiles) console.log(`  - ${f}`);
    return;
  }

  if (sub === 'doctor') {
    const state = store.getHydratedState();
    const scanned = scanInstalledAgents(state.agents);
    const installed = scanned.filter((a) => a.installed);
    const configuredKeys = state.providers.filter((p) => p.keyCount > 0 || p.kind === 'local');
    let gatewayUp = false;
    try {
      const r = await fetch(`http://127.0.0.1:${state.gatewayPort}/api/health`);
      gatewayUp = r.ok;
    } catch {
      gatewayUp = false;
    }
    console.log('灵鹊 Pica 环境体检：');
    console.log(`  • 配置目录：${store.picaHome}`);
    console.log(`  • 密钥库权限：${store.secretsPath} (0600)`);
    console.log(`  • 本地网关 (127.0.0.1:${state.gatewayPort})：${gatewayUp ? '✓ 运行中' : '未启动（运行 npm start 启动）'}`);
    console.log(`  • 已配置可用源：${configuredKeys.map((p) => p.id).join(', ') || '无（运行 pica provider add <id> <key>）'}`);
    console.log(`  • 本机检测到 Agent (${installed.length})：${installed.map((a) => a.name).join(', ') || '暂未检测到 CLI，可直接写入配置'}`);
    return;
  }

  const targetAgentId = ALIAS_MAP[sub];
  if (targetAgentId && args[1]) {
    const cfg = store.getConfig();
    const agent = cfg.agents.find((a) => a.id === targetAgentId);
    if (!agent) {
      console.error(`未找到 Agent: ${sub}`);
      process.exitCode = 1;
      return;
    }
    const model = args[1];
    const res = applyAgentModelOnDisk(
      agent,
      model,
      agent.reasoningEffort,
      cfg.gatewayPort,
      store.backupsDir
    );
    store.updateConfig((c) => {
      c.agents = c.agents.map((a) =>
        a.id === targetAgentId ? { ...a, currentModel: model, installed: true } : a
      );
    });
    console.log(`✓ 已将 ${agent.name} 切换为 ${model}`);
    console.log(`  原子写入：${res.filePath}`);
    return;
  }

  printHelp();
}

main().catch((err) => {
  console.error('pica cli error:', err);
  process.exitCode = 1;
});
