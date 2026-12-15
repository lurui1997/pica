import type { PicaState } from '../types/pica';
import { runPrivacyMasking } from './masking';

export interface CliExecutionResult {
  lines: string[];
  action?:
    | { type: 'set-agent-model'; agentId: string; model: string }
    | { type: 'apply-profile'; profileId: string }
    | { type: 'toggle-theme'; theme: 'light' | 'dark' }
    | { type: 'clear' };
}

export function executePicaCli(rawInput: string, state: PicaState): CliExecutionResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return { lines: [] };

  const tokens = trimmed.split(/\s+/);
  const cmd = tokens[0] === 'pica' || tokens[0] === 'magpie' ? tokens.slice(1) : tokens;
  const sub = cmd[0]?.toLowerCase() ?? 'help';

  if (sub === 'clear') {
    return { lines: [], action: { type: 'clear' } };
  }

  if (sub === 'help' || sub === '--help' || sub === '-h') {
    return {
      lines: [
        '灵鹊 Pica CLI v2.0.0 — 人机协作、多运行时调度与零信任协议网关',
        '',
        '常用命令：',
        '  pica ls                                   查看所有已安装 Agent 及其当前模型',
        '  pica quota                                查看订阅额度窗口与 API 余额',
        '  pica tenant ls                            查看多租户组织及合规策略锁',
        '  pica project ls                           查看协同项目与日/月预算消耗',
        '  pica runtime ls                           查看多运行时网格节点与延迟',
        '  pica token ls                             查看远程 Scoped Token 与状态',
        '  pica <agent> <provider/model>             为指定 Agent 切换模型（如 pica codex deepseek/deepseek-v4-pro）',
        '  pica group ls                             列出所有智能路由组与策略',
        '  pica use <focus|budget|max|offline>       一键切换全局方案 (Profile)',
        '  pica mask test <文本>                     测试隐私脱敏引擎替换效果',
        '  pica settings set theme <light|dark>      切换宣纸浅色 / 夜羽深色主题',
        '  pica clear                                清空终端输出',
      ],
    };
  }

  if (sub === 'tenant' && (cmd[1] === 'ls' || !cmd[1])) {
    const rows = state.tenants.map(
      (t) =>
        `${t.id === state.activeTenantId ? '*' : ' '}${t.id.padEnd(16)} [${t.tier.padEnd(9)}] 脱敏锁=${t.securityPolicy.enforcePrivacyMasking ? 'ON ' : 'OFF'} 月耗 $${t.spendMonthUsd.toFixed(1)}/$${t.monthlyBudgetUsd} · ${t.name}`
    );
    return { lines: ['多租户隔离域：', ...rows] };
  }

  if (sub === 'project' && (cmd[1] === 'ls' || !cmd[1])) {
    const rows = state.projects.map(
      (p) =>
        `${p.key.padEnd(6)} ${p.tenantId.padEnd(15)} 日耗 $${p.spendTodayUsd.toFixed(2)}/$${p.dailyBudgetUsd} · ${p.name}`
    );
    return { lines: ['协同项目列表：', ...rows] };
  }

  if (sub === 'runtime' && (cmd[1] === 'ls' || !cmd[1])) {
    const rows = state.runtimes.map(
      (r) =>
        `${r.id.padEnd(16)} [${r.kind.padEnd(14)}] ${r.status.padEnd(8)} ${`${r.latencyMs}ms`.padEnd(6)} ${r.endpoint}`
    );
    return { lines: ['多运行时网格节点：', ...rows] };
  }

  if (sub === 'token' && (cmd[1] === 'ls' || !cmd[1])) {
    const rows = state.scopedTokens.map(
      (t) =>
        `${t.id.padEnd(18)} ${t.tenantId.padEnd(15)} ${t.role.padEnd(10)} ${t.revoked ? 'revoked' : 'active '} ${t.scopes.join(',')}`
    );
    return { lines: ['Scoped Access Tokens：', ...rows] };
  }

  if (sub === 'ls') {
    const header = `${'AGENT'.padEnd(18)} ${'PROTOCOL'.padEnd(20)} ${'ACTIVE MODEL'.padEnd(28)} EFFORT`;
    const rows = state.agents.map(
      (a) =>
        `${a.id.padEnd(18)} ${a.protocol.padEnd(20)} ${a.currentModel.padEnd(28)} ${a.reasoningEffort}`
    );
    return { lines: [header, '─'.repeat(76), ...rows] };
  }

  if (sub === 'quota') {
    const header = `${'PROVIDER'.padEnd(14)} ${'KIND'.padEnd(14)} ${'HEALTH'.padEnd(14)} QUOTA / BALANCE`;
    const rows = state.providers.map((p) => {
      const info =
        p.kind === 'subscription'
          ? `已用 ${p.quotaUsedPct ?? 0}% · ${p.quotaResetInMinutes ?? 0}m 后重置`
          : p.kind === 'local'
            ? '本机免费推理'
            : `余额 $${(p.balanceUsd ?? 0).toFixed(2)}`;
      return `${p.id.padEnd(14)} ${p.kind.padEnd(14)} ${p.health.padEnd(14)} ${info}`;
    });
    return { lines: [header, '─'.repeat(76), ...rows] };
  }

  if (sub === 'group' && (cmd[1] === 'ls' || cmd[1] === 'list' || !cmd[1])) {
    const rows = state.groups.map(
      (g) => `group/${g.id.padEnd(16)} [${g.strategy.padEnd(11)}] 成员 ${g.members.length} 个 · 默认 ${g.defaultModel}`
    );
    return { lines: ['已配置路由组：', ...rows] };
  }

  if (sub === 'use' && cmd[1]) {
    const target = state.profiles.find(
      (p) => p.id.toLowerCase() === cmd[1].toLowerCase() || p.name === cmd[1]
    );
    if (!target) {
      return {
        lines: [`未找到方案 "${cmd[1]}"。可用方案：${state.profiles.map((p) => p.id).join(', ')}`],
      };
    }
    return {
      lines: [
        `✓ 已切换至方案「${target.name}」(${target.id})`,
        `  已同步原子更新 ${Object.keys(target.assignments).length} 个 Agent 配置文件。`,
      ],
      action: { type: 'apply-profile', profileId: target.id },
    };
  }

  if (sub === 'settings' && cmd[1] === 'set' && cmd[2] === 'theme' && (cmd[3] === 'light' || cmd[3] === 'dark')) {
    return {
      lines: [`✓ 已将外观主题切换为 ${cmd[3] === 'dark' ? '夜羽深色 (dark)' : '宣纸浅色 (light)'}`],
      action: { type: 'toggle-theme', theme: cmd[3] },
    };
  }

  if (sub === 'mask' && cmd[1] === 'test') {
    const sample = cmd.slice(2).join(' ');
    if (!sample) {
      return { lines: ['用法：pica mask test "OPENAI_API_KEY=sk-proj-abc1234567890xyz email=ops@corp.io"'] };
    }
    const res = runPrivacyMasking(
      sample,
      state.maskRules,
      state.customMaskWords,
      state.neverMaskList,
      true
    );
    return {
      lines: [
        `脱敏命中：${res.findings.length} 处${res.blocked ? '（已拦截）' : ''}`,
        `厂商收到：${res.maskedText}`,
      ],
    };
  }

  // Match `pica <agent> <model>`
  const aliasMap: Record<string, string> = {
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

  const agentId = aliasMap[sub];
  if (agentId && cmd[1]) {
    const agent = state.agents.find((a) => a.id === agentId);
    if (agent) {
      return {
        lines: [
          `✓ 已将 ${agent.name} 切换至 ${cmd[1]}`,
          `  原子改写 ${agent.configPath}（保留原注释与缩进）`,
        ],
        action: { type: 'set-agent-model', agentId, model: cmd[1] },
      };
    }
  }

  return {
    lines: [`未知命令：${trimmed}`, '输入 "pica help" 查看完整命令清单。'],
  };
}
