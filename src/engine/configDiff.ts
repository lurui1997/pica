import type { AgentItem } from '../types/pica';

export interface DiffLine {
  type: 'ctx' | 'del' | 'add' | 'comment';
  text: string;
}

function yamlScalar(value: string): string {
  const plain = /^[A-Za-z_][A-Za-z0-9_./-]*$/.test(value);
  const reserved = /^(true|false|yes|no|on|off|y|n|null)$/i.test(value);
  return plain && !reserved ? value : JSON.stringify(value);
}

/**
 * Generates an atomic, surgical config diff that preserves comments,
 * key ordering, and indentation — matching Magpie's core promise.
 */
export function generateSurgicalConfigDiff(
  agent: AgentItem,
  gatewayPort: number
): DiffLine[] {
  const isNative = agent.currentModel === agent.nativeModel;
  const baseUrl = `http://127.0.0.1:${gatewayPort}`;

  if (agent.configFormat === 'toml') {
    return [
      { type: 'comment', text: `# ${agent.configPath} — 注释与键顺序原样保留，原子写入` },
      { type: 'ctx', text: 'approval_policy = "on-request"' },
      { type: 'ctx', text: 'sandbox_mode = "workspace-write"' },
      { type: 'ctx', text: '' },
      {
        type: 'del',
        text: `- model = "${JSON.stringify(agent.nativeModel.split('/').pop() ?? '').slice(1, -1)}"`,
      },
      {
        type: 'add',
        text: `+ model = "${JSON.stringify(agent.currentModel).slice(1, -1)}"`,
      },
      {
        type: 'add',
        text: `+ model_reasoning_effort = "${JSON.stringify(agent.reasoningEffort).slice(1, -1)}"`,
      },
      ...(isNative
        ? [{ type: 'comment' as const, text: '# 已选回原生模型，灵鹊已移除本地网关覆写段' }]
        : [
            { type: 'ctx' as const, text: '' },
            { type: 'add' as const, text: '[model_providers.pica]' },
            { type: 'add' as const, text: `base_url = "${baseUrl}/v1"` },
            { type: 'add' as const, text: 'wire_api = "responses"' },
            { type: 'add' as const, text: 'env_key = "PICA_GATEWAY_KEY"' },
          ]),
    ];
  }

  if (agent.configFormat === 'yaml') {
    return [
      { type: 'comment', text: `# ${agent.configPath} — YAML 注释与缩进无损保留` },
      { type: 'ctx', text: 'telemetry: false' },
      { type: 'del', text: `- model: ${yamlScalar(agent.nativeModel)}` },
      { type: 'add', text: `+ model: ${yamlScalar(agent.currentModel)}` },
      ...(isNative
        ? [{ type: 'comment' as const, text: '# 原生配置已完整恢复' }]
        : [
            { type: 'add' as const, text: `base_url: ${baseUrl}/v1` },
            { type: 'add' as const, text: `reasoning_effort: ${agent.reasoningEffort}` },
          ]),
    ];
  }

  // JSON format (Claude Code, Gemini CLI, OpenCode, Cursor CLI, etc.)
  const envBaseKey =
    agent.protocol === 'anthropic-messages'
      ? 'ANTHROPIC_BASE_URL'
      : agent.protocol === 'google-gemini'
        ? 'GOOGLE_GEMINI_BASE_URL'
        : 'OPENAI_BASE_URL';

  return [
    { type: 'comment', text: `// ${agent.configPath} — 仅修改受控字段，其余配置原封不动` },
    { type: 'ctx', text: '{' },
    { type: 'ctx', text: '  "permissions": { "allow": ["Bash(npm test)", "Read"] },' },
    { type: 'del', text: `-  "model": "${JSON.stringify(agent.nativeModel).slice(1, -1)}",` },
    { type: 'add', text: `+  "model": "${JSON.stringify(agent.currentModel).slice(1, -1)}",` },
    ...(isNative
      ? [{ type: 'comment' as const, text: '  // 已恢复原生通道，不经过本地网关' }]
      : [
          { type: 'add' as const, text: '  "env": {' },
          {
            type: 'add' as const,
            text: `    "${envBaseKey}": "${agent.protocol === 'openai-chat' ? `${baseUrl}/v1` : baseUrl}",`,
          },
          { type: 'add' as const, text: '    "PICA_MANAGED": "1"' },
          { type: 'add' as const, text: '  },' },
        ]),
    { type: 'ctx', text: `  "reasoningEffort": "${JSON.stringify(agent.reasoningEffort).slice(1, -1)}"` },
    { type: 'ctx', text: '}' },
  ];
}
