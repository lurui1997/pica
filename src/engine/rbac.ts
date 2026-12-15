import type {
  ProjectItem,
  RbacPermission,
  TenantItem,
  TenantRole,
  TokenScope,
} from '../types/pica';

export const ROLE_META: Record<TenantRole, { label: string; desc: string }> = {
  owner: {
    label: 'Owner · 租户所有者',
    desc: '拥有全部控制权限，包括租户安全基线、防脱敏锁定与成员权限治理',
  },
  admin: {
    label: 'Admin · 平台管理员',
    desc: '可配置供应商密钥、远程暴露模式、CIDR 白名单与签发 Scoped Token',
  },
  maintainer: {
    label: 'Maintainer · 协作主管',
    desc: '可创建项目、分配运行时并审批/打回/接管高风险 HITL 操作',
  },
  developer: {
    label: 'Developer · 协同研发',
    desc: '可发起任务、在时间线协作交流并调用网关，受高风险审批与预算约束',
  },
  viewer: {
    label: 'Viewer · 只读审计',
    desc: '仅可浏览项目看板、运行时状态与安全审计记录，禁止任何写入或网关调用',
  },
};

export const PERMISSION_META: {
  id: RbacPermission;
  label: string;
  category: string;
}[] = [
  { id: 'workspace:read', label: '查看租户、项目与安全审计', category: '基础只读' },
  { id: 'gateway:invoke', label: '调用网关与多模型推理', category: '网关数据面' },
  { id: 'tasks:write', label: '新建任务、更新状态与发表评论', category: '人机协作' },
  { id: 'projects:write', label: '创建项目、编辑仓库与预算上限', category: '项目管理' },
  { id: 'approvals:decide', label: '批准、打回或人工接管 HITL', category: '高风险门禁' },
  { id: 'runtimes:manage', label: '注册/探活运行时与改写 Agent', category: '运行时管理' },
  { id: 'providers:manage', label: '接入供应商与管理隔离密钥池', category: '模型供应' },
  { id: 'remote:manage', label: '暴露模式、CIDR 与签发/吊销令牌', category: '零信任接入' },
  { id: 'security:manage', label: '修改租户强制脱敏与安全基线', category: '合规治理' },
];

export const ROLE_PERMISSIONS: Record<TenantRole, RbacPermission[]> = {
  owner: [
    'workspace:read',
    'gateway:invoke',
    'tasks:write',
    'projects:write',
    'approvals:decide',
    'runtimes:manage',
    'providers:manage',
    'remote:manage',
    'security:manage',
  ],
  admin: [
    'workspace:read',
    'gateway:invoke',
    'tasks:write',
    'projects:write',
    'approvals:decide',
    'runtimes:manage',
    'providers:manage',
    'remote:manage',
  ],
  maintainer: [
    'workspace:read',
    'gateway:invoke',
    'tasks:write',
    'projects:write',
    'approvals:decide',
    'runtimes:manage',
  ],
  developer: ['workspace:read', 'gateway:invoke', 'tasks:write'],
  viewer: ['workspace:read'],
};

export function hasPermission(role: TenantRole, permission: RbacPermission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function tokenHasScope(scopes: TokenScope[], required: TokenScope): boolean {
  if (scopes.includes('admin')) return true;
  if (required === 'projects:read' && scopes.includes('projects:write')) return true;
  return scopes.includes(required);
}

export function normalizeIp(rawIp: string | undefined | null): string {
  const clean = String(rawIp || '').trim();
  if (!clean) return '127.0.0.1';
  if (clean === '::1' || clean === 'localhost') return '127.0.0.1';
  if (clean.startsWith('::ffff:')) return clean.slice(7);
  return clean;
}

export function isLoopbackIp(rawIp: string | undefined | null): boolean {
  const ip = normalizeIp(rawIp);
  return ip === '127.0.0.1' || ip === '::1' || ip.startsWith('127.');
}

function parseIpv4Int(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const oct = Number(p);
    if (oct < 0 || oct > 255) return null;
    num = (num << 8) | oct;
  }
  return num >>> 0;
}

export function isIpInCidr(rawIp: string, cidr: string): boolean {
  const ip = normalizeIp(rawIp);
  const cleanCidr = cidr.trim();
  if (!cleanCidr) return false;
  if (!cleanCidr.includes('/')) {
    return ip === normalizeIp(cleanCidr);
  }
  const [subnetStr, prefixStr] = cleanCidr.split('/');
  const prefix = Number(prefixStr);
  const ipInt = parseIpv4Int(ip);
  const subnetInt = parseIpv4Int(normalizeIp(subnetStr));
  if (ipInt === null || subnetInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  if (prefix === 0) return true;
  const mask = (~((1 << (32 - prefix)) - 1)) >>> 0;
  return (ipInt & mask) === (subnetInt & mask);
}

export function isIpAllowed(rawIp: string, allowlist: string[]): boolean {
  const ip = normalizeIp(rawIp);
  if (!allowlist || allowlist.length === 0) return isLoopbackIp(ip);
  return allowlist.some((cidr) => isIpInCidr(ip, cidr));
}

export interface BudgetEvaluation {
  blocked: boolean;
  dailyPct: number;
  monthlyPct: number;
  reason?: string;
}

export function evaluateProjectBudget(
  project?: ProjectItem,
  tenant?: TenantItem
): BudgetEvaluation {
  if (!project && !tenant) {
    return { blocked: false, dailyPct: 0, monthlyPct: 0 };
  }
  const dailyPct =
    project && project.dailyBudgetUsd > 0
      ? Math.round((project.spendTodayUsd / project.dailyBudgetUsd) * 100)
      : 0;
  const projMonthlyPct =
    project && project.monthlyBudgetUsd > 0
      ? Math.round((project.spendMonthUsd / project.monthlyBudgetUsd) * 100)
      : 0;
  const tenantMonthlyPct =
    tenant && tenant.monthlyBudgetUsd > 0
      ? Math.round((tenant.spendMonthUsd / tenant.monthlyBudgetUsd) * 100)
      : 0;
  const monthlyPct = Math.max(projMonthlyPct, tenantMonthlyPct);

  if (project && project.status === 'paused') {
    return {
      blocked: true,
      dailyPct,
      monthlyPct,
      reason: `项目「${project.name}」当前处于暂停状态，网关已拒绝推理转发。`,
    };
  }
  if (project && project.dailyBudgetUsd > 0 && project.spendTodayUsd >= project.dailyBudgetUsd) {
    return {
      blocked: true,
      dailyPct,
      monthlyPct,
      reason: `项目「${project.name}」今日预算已达上限 ($${project.spendTodayUsd.toFixed(2)} / $${project.dailyBudgetUsd.toFixed(2)})，已触发日额度熔断。`,
    };
  }
  if (project && project.monthlyBudgetUsd > 0 && project.spendMonthUsd >= project.monthlyBudgetUsd) {
    return {
      blocked: true,
      dailyPct,
      monthlyPct,
      reason: `项目「${project.name}」本月预算已耗尽 ($${project.spendMonthUsd.toFixed(2)} / $${project.monthlyBudgetUsd.toFixed(2)})，已触发月额度熔断。`,
    };
  }
  if (tenant && tenant.monthlyBudgetUsd > 0 && tenant.spendMonthUsd >= tenant.monthlyBudgetUsd) {
    return {
      blocked: true,
      dailyPct,
      monthlyPct,
      reason: `租户「${tenant.name}」月度总额度已达上限 ($${tenant.spendMonthUsd.toFixed(2)} / $${tenant.monthlyBudgetUsd.toFixed(2)})，已触发租户级熔断。`,
    };
  }
  return { blocked: false, dailyPct, monthlyPct };
}
