import type {
  ApprovalActionType,
  ApprovalRequest,
  CollabTask,
  PicaState,
  ProjectItem,
  SecurityAuditEvent,
  TaskRiskLevel,
  TaskStatus,
} from '../types/pica';

export interface CreateProjectInput {
  name: string;
  key: string;
  description: string;
  repoUrl: string;
  defaultBranch: string;
  workdir: string;
  routingGroupId: string;
  dailyBudgetUsd: number;
  monthlyBudgetUsd: number;
  leadHuman: string;
}

export function createProjectInState(
  state: PicaState,
  input: CreateProjectInput
): { nextState: PicaState; project: ProjectItem } {
  const cleanKey = input.key.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'PROJ';
  const id = `proj-${cleanKey.toLowerCase()}-${Date.now().toString(36).slice(-4)}`;
  const activeTenant = state.tenants.find((t) => t.id === state.activeTenantId);
  const cappedMonthly = activeTenant
    ? Math.min(Math.max(10, input.monthlyBudgetUsd), activeTenant.securityPolicy.maxMonthlyBudgetUsd)
    : Math.max(10, input.monthlyBudgetUsd);

  const project: ProjectItem = {
    id,
    tenantId: state.activeTenantId,
    name: input.name.trim() || '未命名项目',
    key: cleanKey,
    description: input.description.trim() || '人机协同工程工作区',
    repoUrl: input.repoUrl.trim() || `https://github.com/org/${cleanKey.toLowerCase()}`,
    defaultBranch: input.defaultBranch.trim() || 'main',
    workdir: input.workdir.trim() || `~/workspace/${cleanKey.toLowerCase()}`,
    routingGroupId: input.routingGroupId || state.groups[0]?.id || 'coding-intent',
    boundRuntimeIds: state.runtimes
      .filter((r) => r.tenantId === state.activeTenantId)
      .slice(0, 2)
      .map((r) => r.id),
    boundInstructionIds: state.instructions.filter((i) => i.enabled).map((i) => i.id),
    boundMcpIds: state.mcpServers.filter((m) => m.enabled).map((m) => m.id),
    dailyBudgetUsd: Math.max(1, Number(input.dailyBudgetUsd) || 15),
    spendTodayUsd: 0,
    monthlyBudgetUsd: cappedMonthly,
    spendMonthUsd: 0,
    status: 'active',
    leadHuman: input.leadHuman.trim() || 'Lin Chen',
  };

  return {
    project,
    nextState: {
      ...state,
      activeProjectId: project.id,
      projects: [project, ...state.projects],
    },
  };
}

export interface CreateTaskInput {
  projectId: string;
  title: string;
  description: string;
  riskLevel: TaskRiskLevel;
  humanOwner: string;
  runtimeId: string;
  branchName?: string;
  actionType?: ApprovalActionType;
}

export function createTaskInState(
  state: PicaState,
  input: CreateTaskInput
): { nextState: PicaState; task: CollabTask; createdApproval?: ApprovalRequest } {
  const project =
    state.projects.find((p) => p.id === input.projectId) ??
    state.projects.find((p) => p.id === state.activeProjectId) ??
    state.projects[0];
  const runtime =
    state.runtimes.find((r) => r.id === input.runtimeId) ??
    state.runtimes.find((r) => r.tenantId === state.activeTenantId) ??
    state.runtimes[0];
  const tenant = state.tenants.find((t) => t.id === (project?.tenantId || state.activeTenantId));

  const taskId = `task-${Date.now().toString(36)}`;
  const branchSlug =
    input.branchName?.trim() ||
    `feat/${(project?.key || 'pica').toLowerCase()}-${taskId.slice(-4)}`;
  const worktreePath = `${project?.workdir || '~/workspace/pica'}/.worktrees/${branchSlug.replace(/\//g, '-')}`;

  const needsApproval =
    input.riskLevel === 'high' && Boolean(tenant?.securityPolicy.requireApprovalForHighRisk ?? true);

  const task: CollabTask = {
    id: taskId,
    tenantId: project?.tenantId || state.activeTenantId,
    projectId: project?.id || state.activeProjectId,
    title: input.title.trim() || '新协作任务',
    description: input.description.trim() || '由人类发起，分配至指定运行时执行并经门禁审查。',
    status: needsApproval ? 'awaiting_approval' : 'in_progress',
    riskLevel: input.riskLevel,
    humanOwner: input.humanOwner.trim() || project?.leadHuman || 'Lin Chen',
    runtimeId: runtime?.id || 'rt-claude-local',
    branchName: branchSlug,
    worktreePath,
    estimatedCostUsd: input.riskLevel === 'high' ? 1.8 : input.riskLevel === 'medium' ? 0.65 : 0.2,
    updatedAt: '刚刚',
    comments: [
      {
        id: `c-${Date.now().toString(36)}-1`,
        author: input.humanOwner.trim() || 'Lin Chen',
        authorKind: 'human',
        roleLabel: 'Human Lead',
        content: `创建任务并分派至运行时「${runtime?.name || input.runtimeId}」（分支 ${branchSlug}）。`,
        timestamp: '刚刚',
      },
      ...(needsApproval
        ? [
            {
              id: `c-${Date.now().toString(36)}-2`,
              author: runtime?.name || 'AI Runtime',
              authorKind: 'ai' as const,
              roleLabel: 'Runtime Gate',
              content: '检测到高风险变更范围，已自动暂停并在 HITL 队列生成待人工批准单。',
              timestamp: '刚刚',
            },
          ]
        : []),
    ],
  };

  let createdApproval: ApprovalRequest | undefined;
  let nextApprovals = state.approvals;
  if (needsApproval) {
    createdApproval = {
      id: `apr-${Date.now().toString(36)}`,
      tenantId: task.tenantId,
      projectId: task.projectId,
      taskId: task.id,
      title: `高风险放行：${task.title}`,
      runtimeId: task.runtimeId,
      runtimeName: runtime?.name || task.runtimeId,
      actionType: input.actionType || 'shell_exec',
      riskLevel: 'high',
      summary: `${runtime?.name || 'AI Runtime'} 申请在 ${branchSlug} 执行高风险变更，等待人类审批放行。`,
      diffPreview: `--- a/${branchSlug}/plan.md\n+++ b/${branchSlug}/plan.md\n@@ -1,2 +1,4 @@\n+# Pica HITL Execution Gate\n+runtime: ${runtime?.name || task.runtimeId}\n+risk: high (requires human sign-off)\n+worktree: ${worktreePath}`,
      status: 'pending',
      requestedAt: '刚刚',
    };
    nextApprovals = [createdApproval, ...state.approvals];
  }

  return {
    task,
    createdApproval,
    nextState: {
      ...state,
      tasks: [task, ...state.tasks],
      approvals: nextApprovals,
    },
  };
}

export function moveTaskStatusInState(
  state: PicaState,
  taskId: string,
  status: TaskStatus,
  actor = 'Lin Chen'
): PicaState {
  return {
    ...state,
    tasks: state.tasks.map((t) =>
      t.id === taskId
        ? {
            ...t,
            status,
            updatedAt: '刚刚',
            comments: [
              ...t.comments,
              {
                id: `c-${Date.now().toString(36)}`,
                author: actor,
                authorKind: 'system',
                roleLabel: 'Workflow',
                content: `任务状态已切换为 ${status}`,
                timestamp: '刚刚',
              },
            ],
          }
        : t
    ),
  };
}

export function addTaskCommentInState(
  state: PicaState,
  taskId: string,
  params: {
    author: string;
    authorKind: 'human' | 'ai' | 'system';
    roleLabel: string;
    content: string;
  }
): PicaState {
  const clean = params.content.trim();
  if (!clean) return state;
  return {
    ...state,
    tasks: state.tasks.map((t) =>
      t.id === taskId
        ? {
            ...t,
            updatedAt: '刚刚',
            comments: [
              ...t.comments,
              {
                id: `c-${Date.now().toString(36)}`,
                author: params.author,
                authorKind: params.authorKind,
                roleLabel: params.roleLabel,
                content: clean,
                timestamp: '刚刚',
              },
            ],
          }
        : t
    ),
  };
}

export function decideApprovalInState(
  state: PicaState,
  approvalId: string,
  decision: 'approve' | 'reject' | 'takeover',
  actor: string,
  note?: string,
  sourceIp = '127.0.0.1'
): { nextState: PicaState; auditEvent?: SecurityAuditEvent } {
  const approval = state.approvals.find((a) => a.id === approvalId);
  if (!approval) return { nextState: state };

  const statusMap = {
    approve: 'approved',
    reject: 'rejected',
    takeover: 'taken_over',
  } as const;
  const taskStatusMap: Record<'approve' | 'reject' | 'takeover', TaskStatus> = {
    approve: 'completed',
    reject: 'changes_requested',
    takeover: 'in_progress',
  };
  const labelMap = {
    approve: '批准放行',
    reject: '打回修改',
    takeover: '人工接管',
  };

  const cleanNote = note?.trim() || `${actor} 选择了「${labelMap[decision]}」。`;
  const nextApprovals = state.approvals.map((a) =>
    a.id === approvalId
      ? {
          ...a,
          status: statusMap[decision],
          decidedBy: actor,
          decidedAt: '刚刚',
          decisionNote: cleanNote,
        }
      : a
  );

  const nextTasks = state.tasks.map((t) => {
    if (t.id !== approval.taskId) return t;
    return {
      ...t,
      status: taskStatusMap[decision],
      humanOwner: decision === 'takeover' ? actor : t.humanOwner,
      updatedAt: '刚刚',
      comments: [
        ...t.comments,
        {
          id: `c-${Date.now().toString(36)}`,
          author: actor,
          authorKind: 'human' as const,
          roleLabel: 'HITL Decision',
          content: `[${labelMap[decision]}] ${cleanNote}`,
          timestamp: '刚刚',
        },
      ],
    };
  });

  const auditEvent: SecurityAuditEvent = {
    id: `aud-${Date.now().toString(36)}`,
    timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    tenantId: approval.tenantId,
    actor,
    actorRole: state.activeRole,
    action: `approval:${decision}`,
    target: `${approval.projectId} / ${approval.title}`,
    sourceIp,
    outcome: 'allow',
    detail: cleanNote,
  };

  return {
    auditEvent,
    nextState: {
      ...state,
      approvals: nextApprovals,
      tasks: nextTasks,
      securityAudit: [auditEvent, ...state.securityAudit].slice(0, 80),
    },
  };
}
