import { PROVIDER_PRESETS } from '../src/data/seed';
import type { ScopedAccessToken, TenantRole, TokenScope } from '../src/types/pica';
import {
  applyAgentModelOnDisk,
  restoreAgentConfigOnDisk,
  scanInstalledAgents,
} from './agentConfig';
import { createPicaServer } from './index';
import { syncLibraryToDisk } from './librarySync';
import { issueScopedTokenMaterial } from './security';
import { PicaLocalStore } from './storage';
import { runPrivacyMasking } from '../src/engine/masking';
import { PICA_VERSION } from './version';

const TENANT_ROLES: readonly TenantRole[] = ['owner', 'admin', 'maintainer', 'developer', 'viewer'];
const TOKEN_SCOPES: readonly TokenScope[] = [
  'gateway:invoke',
  'projects:read',
  'projects:write',
  'approvals:decide',
  'runtimes:manage',
  'admin',
];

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
灵鹊 Pica CLI v${PICA_VERSION} — 人机协作、多运行时调度与零信任协议网关

用法：
  pica start [--port=3425] [--lan]             启动本地协议网关与控制台 (127.0.0.1:3425)
  pica ls                                      扫描并查看本机 Agent、配置文件与当前模型
  pica provider add <id> [apiKey] [--base-url] 配置供应商密钥并存入 ~/.pica/secrets.json (0600)
  pica <agent> <provider/model|group/id>       原子改写指定 Agent 配置文件并接入本地网关
  pica restore <agent>                         恢复 Agent 原生模型配置（保留原备份）
  pica use <focus|budget|max|offline>          一键切换全局方案并同步写入本机 Agent 配置
  pica quota                                   查看所有供应商密钥状态、额度窗口与健康状态
  pica sync                                    将统一资料库中的指令与 MCP 写入各 Agent
  pica group ls                                查看智能路由组、策略与默认模型
  pica mask test <文本>                        用当前脱敏规则试算一段文本
  pica tenant ls                               查看多租户组织及安全合规策略基线
  pica project ls                              查看所有协同项目、仓库与预算熔断状态
  pica runtime ls                              查看多运行时网格节点（CLI/ACP/Docker/Local/Remote）
  pica token ls                                查看远程访问 Scoped Token 列表与状态
  pica token create <name> [--tenant=] [--scopes=] 签发一次性 Scoped Bearer Token
  pica token revoke <tokenId>                  立即吊销指定远程访问令牌
  pica doctor                                  检查本地网关端口、配置目录与已安装 Agent 状态
  pica version                                 显示版本号
`);
}

async function main() {
  const args = process.argv.slice(2);
  const sub = args[0]?.toLowerCase() ?? 'help';

  if (sub === 'help' || sub === '--help' || sub === '-h') {
    printHelp();
    return;
  }

  if (sub === 'version' || sub === '--version' || sub === '-v') {
    console.log(PICA_VERSION);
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

  if (sub === 'group' && (args[1] === 'ls' || args[1] === 'list' || !args[1])) {
    const state = store.getHydratedState();
    console.log(`${'GROUP'.padEnd(24)} ${'STRATEGY'.padEnd(13)} ${'MEMBERS'.padEnd(8)} DEFAULT`);
    console.log('─'.repeat(84));
    for (const g of state.groups) {
      console.log(
        `${`group/${g.id}`.padEnd(24)} ${g.strategy.padEnd(13)} ${String(g.members.length).padEnd(8)} ${g.defaultModel}`
      );
    }
    return;
  }

  if (sub === 'mask' && args[1] === 'test') {
    const sample = args.slice(2).join(' ');
    if (!sample) {
      console.error('用法：pica mask test "OPENAI_API_KEY=sk-proj-abc1234567890xyz email=ops@corp.io"');
      process.exitCode = 1;
      return;
    }
    const state = store.getHydratedState();
    const res = runPrivacyMasking(
      sample,
      state.maskRules,
      state.customMaskWords,
      state.neverMaskList,
      true
    );
    console.log(`脱敏命中：${res.findings.length} 处${res.blocked ? '（已拦截）' : ''}`);
    console.log(`厂商收到：${res.maskedText}`);
    return;
  }

  if (sub === 'tenant' && (args[1] === 'ls' || !args[1])) {
    const state = store.getHydratedState();
    console.log(`${'TENANT ID'.padEnd(18)} ${'TIER'.padEnd(11)} ${'MASK LOCK'.padEnd(10)} ${'BUDGET'.padEnd(18)} NAME`);
    console.log('─'.repeat(84));
    for (const t of state.tenants) {
      const activeMark = t.id === state.activeTenantId ? '*' : ' ';
      console.log(
        `${activeMark}${t.id.padEnd(17)} ${t.tier.padEnd(11)} ${(t.securityPolicy.enforcePrivacyMasking ? 'locked' : 'flex').padEnd(10)} $${t.spendMonthUsd.toFixed(1)}/$${t.monthlyBudgetUsd}`.padEnd(
          60
        ) + ` ${t.name}`
      );
    }
    return;
  }

  if (sub === 'project' && (args[1] === 'ls' || !args[1])) {
    const state = store.getHydratedState();
    console.log(`${'KEY'.padEnd(8)} ${'TENANT'.padEnd(16)} ${'TODAY BUDGET'.padEnd(18)} ${'GROUP'.padEnd(16)} NAME`);
    console.log('─'.repeat(84));
    for (const p of state.projects) {
      console.log(
        `${p.key.padEnd(8)} ${p.tenantId.padEnd(16)} $${p.spendTodayUsd.toFixed(2)}/$${p.dailyBudgetUsd}`.padEnd(
          44
        ) + `${p.routingGroupId.padEnd(16)} ${p.name}`
      );
    }
    return;
  }

  if (sub === 'runtime' && (args[1] === 'ls' || !args[1])) {
    const state = store.getHydratedState();
    console.log(`${'ID'.padEnd(18)} ${'KIND'.padEnd(16)} ${'STATUS'.padEnd(10)} ${'LAT'.padEnd(7)} ENDPOINT`);
    console.log('─'.repeat(88));
    for (const r of state.runtimes) {
      console.log(
        `${r.id.padEnd(18)} ${r.kind.padEnd(16)} ${r.status.padEnd(10)} ${`${r.latencyMs}ms`.padEnd(7)} ${r.endpoint}`
      );
    }
    return;
  }

  if (sub === 'token') {
    const action = args[1]?.toLowerCase() ?? 'ls';
    if (action === 'ls') {
      const state = store.getHydratedState();
      console.log(`${'TOKEN ID'.padEnd(20)} ${'TENANT'.padEnd(16)} ${'ROLE'.padEnd(12)} ${'STATUS'.padEnd(9)} SCOPES`);
      console.log('─'.repeat(88));
      for (const tok of state.scopedTokens) {
        console.log(
          `${tok.id.padEnd(20)} ${tok.tenantId.padEnd(16)} ${tok.role.padEnd(12)} ${(tok.revoked ? 'revoked' : 'active').padEnd(9)} ${tok.scopes.join(',')}`
        );
      }
      return;
    }

    if (action === 'create' && args[2]) {
      const name = args[2];
      const tenantFlag = args.find((a) => a.startsWith('--tenant='))?.split('=')[1];
      const projectFlag = args.find((a) => a.startsWith('--project='))?.split('=')[1];
      const roleFlag = (args.find((a) => a.startsWith('--role='))?.split('=')[1] ||
        'developer') as TenantRole;
      const scopesFlag = args.find((a) => a.startsWith('--scopes='))?.split('=')[1];
      const scopes: TokenScope[] = scopesFlag
        ? (scopesFlag.split(',').filter(Boolean) as TokenScope[])
        : ['gateway:invoke', 'projects:read'];

      const known = store.getConfig();
      const tenantId = tenantFlag || known.activeTenantId;
      const problems: string[] = [];
      if (!known.tenants.some((t) => t.id === tenantId)) {
        problems.push(`未知租户：${tenantId}（可用：${known.tenants.map((t) => t.id).join(', ')}）`);
      }
      if (!TENANT_ROLES.includes(roleFlag)) {
        problems.push(`未知角色：${roleFlag}（可用：${TENANT_ROLES.join(', ')}）`);
      }
      const unknownScopes = scopes.filter((scope) => !TOKEN_SCOPES.includes(scope));
      if (unknownScopes.length > 0) {
        problems.push(`未知作用域：${unknownScopes.join(', ')}（可用：${TOKEN_SCOPES.join(', ')}）`);
      }
      if (projectFlag) {
        const project = known.projects.find((p) => p.id === projectFlag);
        if (!project || project.tenantId !== tenantId) {
          problems.push(`租户 ${tenantId} 下没有项目：${projectFlag}`);
        }
      }
      if (problems.length > 0) {
        for (const problem of problems) console.error(problem);
        process.exitCode = 1;
        return;
      }

      const { plainToken, prefix, tokenHash } = issueScopedTokenMaterial();
      const cfg = store.getConfig();
      const id = `tok-${Date.now().toString(36)}`;
      const newToken: ScopedAccessToken = {
        id,
        name,
        prefix,
        tenantId: tenantFlag || cfg.activeTenantId,
        projectId: projectFlag,
        role: roleFlag,
        scopes,
        createdBy: 'cli-operator',
        createdAt: new Date().toISOString().slice(0, 10),
        expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
        dailyBudgetUsd: 15,
        spendTodayUsd: 0,
        revoked: false,
      };
      store.saveScopedTokenHash(newToken.id, tokenHash);
      store.updateConfig((c) => {
        c.scopedTokens = [newToken, ...c.scopedTokens];
      });
      console.log(`✓ 已签发 Scoped Token：${newToken.id} (${newToken.name})`);
      console.log(`  归属租户：${newToken.tenantId} · 角色：${newToken.role} · 作用域：${newToken.scopes.join(', ')}`);
      console.log(`  一次性明文凭证（仅本次显示，服务端仅存 SHA-256 哈希）：`);
      console.log(`  ${plainToken}`);
      return;
    }

    if (action === 'revoke' && args[2]) {
      const tokenId = args[2];
      let matched = false;
      store.updateConfig((c) => {
        c.scopedTokens = c.scopedTokens.map((t) => {
          if (t.id !== tokenId) return t;
          matched = true;
          return { ...t, revoked: true };
        });
      });
      if (!matched) {
        console.error(`未找到 Token: ${tokenId}`);
        process.exitCode = 1;
        return;
      }
      console.log(`✓ 已立即吊销令牌 ${tokenId}`);
      return;
    }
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

  if (args.length > 0) {
    console.error(`未知命令：${args.join(' ')}`);
    process.exitCode = 1;
  }
  printHelp();
}

main().catch((err) => {
  console.error('pica cli error:', err);
  process.exitCode = 1;
});
