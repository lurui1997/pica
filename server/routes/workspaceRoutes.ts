import {
  addTaskCommentInState,
  createProjectInState,
  createTaskInState,
  decideApprovalInState,
  moveTaskStatusInState,
} from '../../src/engine/collaboration';
import type {
  ApprovalActionType,
  ProjectItem,
  RuntimeKind,
  RuntimeNode,
  RuntimeStatus,
  TaskRiskLevel,
  TaskStatus,
} from '../../src/types/pica';
import type { MicroRouter } from '../httpRouter';
import { parseOptionalBudget } from '../budgets';
import { recordAudit } from '../security';
import type { RouteDeps } from './gatewayRoutes';

export function registerWorkspaceRoutes(app: MicroRouter, deps: RouteDeps): void {
  const { store, hydrate, getLivePort } = deps;

  app.post(
    '/api/projects',
    async (ctx) => {
      const body = await ctx.jsonBody();
      const dailyBudgetUsd = parseOptionalBudget(body.dailyBudgetUsd, 20);
      if (dailyBudgetUsd === null) {
        return ctx.send(400, { error: 'dailyBudgetUsd must be a finite non-negative number' });
      }
      const monthlyBudgetUsd = parseOptionalBudget(body.monthlyBudgetUsd, 250);
      if (monthlyBudgetUsd === null) {
        return ctx.send(400, { error: 'monthlyBudgetUsd must be a finite non-negative number' });
      }
      const current = store.getHydratedState(ctx.sec!.tenantId);
      const { nextState, project } = createProjectInState(
        { ...current, activeTenantId: ctx.sec!.tenantId },
        {
          name: String(body.name || '新协作项目'),
          key: String(body.key || 'NEW'),
          description: String(body.description || ''),
          repoUrl: String(body.repoUrl || ''),
          defaultBranch: String(body.defaultBranch || 'main'),
          workdir: String(body.workdir || ''),
          routingGroupId: String(
            body.routingGroupId || current.groups[0]?.id || 'coding-intent'
          ),
          dailyBudgetUsd,
          monthlyBudgetUsd,
          leadHuman: String(body.leadHuman || ctx.sec!.actor),
        }
      );
      store.updateConfig((cfg) => {
        cfg.projects = nextState.projects;
        cfg.activeProjectId = nextState.activeProjectId;
      });
      recordAudit(store, {
        tenantId: ctx.sec!.tenantId,
        actor: ctx.sec!.actor,
        actorRole: ctx.sec!.actorRole,
        action: 'project:created',
        target: `${project.name} (${project.key})`,
        sourceIp: ctx.sec!.sourceIp,
        outcome: 'allow',
        detail: `创建项目工作区，日预算=$${project.dailyBudgetUsd}，月预算=$${project.monthlyBudgetUsd}。`,
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'projects:write', requiredScope: 'projects:write' }
  );

  app.patch(
    '/api/projects/:id',
    async (ctx) => {
      const projectId = ctx.params.id;
      const body = (await ctx.jsonBody()) as Partial<ProjectItem>;
      for (const field of ['name', 'key', 'description', 'repoUrl', 'defaultBranch', 'workdir', 'routingGroupId', 'leadHuman'] as const) {
        if (body[field] !== undefined && typeof body[field] !== 'string') {
          return ctx.send(400, { error: `${field} must be a string` });
        }
      }
      if (body.status !== undefined && body.status !== 'active' && body.status !== 'paused') {
        return ctx.send(400, { error: 'status must be active or paused' });
      }
      for (const field of ['dailyBudgetUsd', 'monthlyBudgetUsd'] as const) {
        const value = body[field];
        if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
          return ctx.send(400, { error: `${field} must be a finite non-negative number` });
        }
      }
      let updated = false;
      store.updateConfig((cfg) => {
        const tenant = cfg.tenants.find((t) => t.id === ctx.sec!.tenantId);
        cfg.projects = cfg.projects.map((p) => {
          if (p.id !== projectId) return p;
          updated = true;
          const nextMonthly =
            typeof body.monthlyBudgetUsd === 'number'
              ? Math.min(
                  Math.max(1, body.monthlyBudgetUsd),
                  tenant?.securityPolicy.maxMonthlyBudgetUsd ?? body.monthlyBudgetUsd
                )
              : p.monthlyBudgetUsd;
          // Identity, tenant ownership, and spend counters are server-managed.
          const { id: _id, tenantId: _tenantId, spendTodayUsd: _today, spendMonthUsd: _month, ...changes } = body;
          return { ...p, ...changes, monthlyBudgetUsd: nextMonthly };
        });
      });
      if (!updated) return ctx.send(404, { error: `Unknown project: ${projectId}` });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'projects:write', requiredScope: 'projects:write' }
  );

  app.post(
    '/api/tasks',
    async (ctx) => {
      const body = await ctx.jsonBody();
      if (body.riskLevel !== undefined && !['low', 'medium', 'high'].includes(body.riskLevel as string)) {
        return ctx.send(400, { error: 'riskLevel must be low, medium, or high' });
      }
      if (
        body.actionType !== undefined &&
        !['git_push', 'prod_migration', 'shell_exec', 'secret_access', 'budget_override'].includes(body.actionType as string)
      ) {
        return ctx.send(400, { error: 'actionType is not a supported approval action' });
      }
      for (const field of ['title', 'description', 'projectId', 'humanOwner', 'runtimeId', 'branchName']) {
        if (body[field] !== undefined && body[field] !== null && typeof body[field] !== 'string') {
          return ctx.send(400, { error: `${field} must be a string` });
        }
      }
      const current = store.getHydratedState(ctx.sec!.tenantId);
      const { nextState, task, createdApproval } = createTaskInState(
        { ...current, activeTenantId: ctx.sec!.tenantId },
        {
          projectId: String(body.projectId || current.activeProjectId),
          title: String(body.title || ''),
          description: String(body.description || ''),
          riskLevel: (body.riskLevel as TaskRiskLevel) || 'medium',
          humanOwner: String(body.humanOwner || ctx.sec!.actor),
          runtimeId: String(body.runtimeId || 'rt-claude-local'),
          branchName: typeof body.branchName === 'string' ? body.branchName : undefined,
          actionType: (body.actionType as ApprovalActionType) || 'shell_exec',
        }
      );
      store.updateConfig((cfg) => {
        cfg.tasks = nextState.tasks;
        cfg.approvals = nextState.approvals;
      });
      if (createdApproval) {
        recordAudit(store, {
          tenantId: task.tenantId,
          actor: ctx.sec!.actor,
          actorRole: ctx.sec!.actorRole,
          action: 'approval:requested',
          target: createdApproval.title,
          sourceIp: ctx.sec!.sourceIp,
          outcome: 'allow',
          detail: '高风险任务已自动挂起并生成 HITL 人工审批请求。',
        });
      }
      ctx.send(200, {
        ok: true,
        task,
        createdApproval,
        state: hydrate(ctx.sec!.tenantId),
      });
    },
    { requiredPermission: 'tasks:write', requiredScope: 'projects:write' }
  );

  app.post(
    '/api/tasks/:id/comments',
    async (ctx) => {
      const body = await ctx.jsonBody();
      if (typeof body.content !== 'string' || body.content.trim() === '') {
        return ctx.send(400, { error: 'content must be a non-empty string' });
      }
      for (const field of ['author', 'roleLabel']) {
        if (body[field] !== undefined && body[field] !== null && typeof body[field] !== 'string') {
          return ctx.send(400, { error: `${field} must be a string` });
        }
      }
      if (body.authorKind !== undefined && !['ai', 'system', 'human'].includes(body.authorKind as string)) {
        return ctx.send(400, { error: 'authorKind must be ai, system, or human' });
      }
      const current = store.getHydratedState(ctx.sec!.tenantId);
      if (!current.tasks.some((t) => t.id === ctx.params.id)) {
        return ctx.send(404, { error: `Unknown task: ${ctx.params.id}` });
      }
      const nextState = addTaskCommentInState(current, ctx.params.id, {
        author: String(body.author || ctx.sec!.actor),
        authorKind:
          body.authorKind === 'ai'
            ? 'ai'
            : body.authorKind === 'system'
              ? 'system'
              : 'human',
        roleLabel: String(body.roleLabel || ctx.sec!.role),
        content: String(body.content || ''),
      });
      store.updateConfig((cfg) => {
        cfg.tasks = nextState.tasks;
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'tasks:write', requiredScope: 'projects:write' }
  );

  app.patch(
    '/api/tasks/:id',
    async (ctx) => {
      const taskId = ctx.params.id;
      const body = await ctx.jsonBody();
      if (
        body.status !== undefined &&
        !['backlog', 'in_progress', 'awaiting_approval', 'changes_requested', 'completed'].includes(body.status as string)
      ) {
        return ctx.send(400, { error: 'status is not a supported task status' });
      }
      const current = store.getHydratedState(ctx.sec!.tenantId);
      let nextTasks = current.tasks;
      if (typeof body.status === 'string') {
        nextTasks = moveTaskStatusInState(
          current,
          taskId,
          body.status as TaskStatus,
          ctx.sec!.actor
        ).tasks;
      }
      if (typeof body.runtimeId === 'string' || typeof body.humanOwner === 'string') {
        nextTasks = nextTasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                ...(typeof body.runtimeId === 'string' ? { runtimeId: body.runtimeId } : {}),
                ...(typeof body.humanOwner === 'string'
                  ? { humanOwner: body.humanOwner }
                  : {}),
              }
            : t
        );
      }
      store.updateConfig((cfg) => {
        cfg.tasks = nextTasks;
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'tasks:write', requiredScope: 'projects:write' }
  );

  app.post(
    '/api/approvals/:id/decide',
    async (ctx) => {
      const approvalId = ctx.params.id;
      const body = await ctx.jsonBody();
      const decision = body.decision as 'approve' | 'reject' | 'takeover';
      if (!['approve', 'reject', 'takeover'].includes(decision)) {
        return ctx.send(400, { error: 'Invalid decision (approve|reject|takeover)' });
      }
      const current = store.getHydratedState(ctx.sec!.tenantId);
      if (!current.approvals.some((a) => a.id === approvalId)) {
        return ctx.send(404, { error: `Unknown approval: ${approvalId}` });
      }
      const { nextState, auditEvent } = decideApprovalInState(
        current,
        approvalId,
        decision,
        ctx.sec!.actor,
        typeof body.note === 'string' ? body.note : undefined,
        ctx.sec!.sourceIp
      );
      store.updateConfig((cfg) => {
        cfg.approvals = nextState.approvals;
        cfg.tasks = nextState.tasks;
      });
      if (auditEvent) {
        store.recordSecurityAudit({
          ...auditEvent,
          actorRole: ctx.sec!.actorRole,
        });
      }
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'approvals:decide', requiredScope: 'approvals:decide' }
  );

  app.post(
    '/api/runtimes',
    async (ctx) => {
      const body = await ctx.jsonBody();
      const runtimeKinds = ['local-cli', 'acp', 'docker-sandbox', 'local-llm', 'remote-node', 'mcp-host'];
      const runtimeProtocols = ['anthropic-messages', 'openai-responses', 'openai-chat', 'google-gemini', 'acp', 'mcp', 'ssh-tunnel'];
      if (body.kind !== undefined && !runtimeKinds.includes(body.kind as string)) {
        return ctx.send(400, { error: 'kind is not a supported runtime kind' });
      }
      if (body.protocol !== undefined && !runtimeProtocols.includes(body.protocol as string)) {
        return ctx.send(400, { error: 'protocol is not a supported runtime protocol' });
      }
      if (
        body.maxSlots !== undefined &&
        (typeof body.maxSlots !== 'number' || !Number.isInteger(body.maxSlots) || body.maxSlots < 1)
      ) {
        return ctx.send(400, { error: 'maxSlots must be a positive integer' });
      }
      for (const field of ['name', 'endpoint', 'defaultModel', 'workdir']) {
        if (body[field] !== undefined && body[field] !== null && typeof body[field] !== 'string') {
          return ctx.send(400, { error: `${field} must be a string` });
        }
      }
      if (
        body.capabilities !== undefined &&
        (!Array.isArray(body.capabilities) || !body.capabilities.every((item: unknown) => typeof item === 'string'))
      ) {
        return ctx.send(400, { error: 'capabilities must be an array of strings' });
      }
      const kind = (body.kind as RuntimeKind) || 'acp';
      const newRuntime: RuntimeNode = {
        id: `rt-${Date.now().toString(36)}`,
        tenantId: ctx.sec!.tenantId,
        name: String(body.name || 'Custom Runtime Node').trim(),
        kind,
        endpoint: String(body.endpoint || 'http://127.0.0.1:7340/acp').trim(),
        protocol: (body.protocol as RuntimeNode['protocol']) || 'acp',
        defaultModel: String(body.defaultModel || 'group/coding-intent'),
        status: 'online',
        latencyMs: 18,
        activeSlots: 0,
        maxSlots: Math.max(1, Number(body.maxSlots) || 4),
        workdir: typeof body.workdir === 'string' ? body.workdir : undefined,
        capabilities: Array.isArray(body.capabilities)
          ? body.capabilities.map(String)
          : ['ACP v1', 'Remote Tasks'],
        lastHeartbeat: '刚刚',
        isolation:
          kind === 'docker-sandbox'
            ? 'container'
            : kind === 'remote-node'
              ? 'remote-vm'
              : kind === 'local-cli'
                ? 'worktree'
                : 'host',
      };
      store.updateConfig((cfg) => {
        cfg.runtimes = [newRuntime, ...cfg.runtimes];
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage', requiredScope: 'runtimes:manage' }
  );

  app.post(
    '/api/runtimes/:id/probe',
    async (ctx) => {
      const runtimeId = ctx.params.id;
      const rt = store.getConfig().runtimes.find((r) => r.id === runtimeId);
      if (!rt) return ctx.send(404, { error: `Unknown runtime: ${runtimeId}` });

      let nextStatus: RuntimeStatus = 'online';
      let latencyMs = rt.latencyMs;
      let message = `${rt.name} 本地运行时在线`;
      const started = Date.now();

      if (rt.endpoint.startsWith('http://') || rt.endpoint.startsWith('https://')) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2500);
        try {
          const probeTarget = rt.endpoint.includes('127.0.0.1:3425')
            ? `http://127.0.0.1:${getLivePort()}/api/health`
            : rt.endpoint;
          const resp = await fetch(probeTarget, { method: 'GET', signal: ctrl.signal });
          clearTimeout(timer);
          latencyMs = Math.max(1, Date.now() - started);
          if (resp.ok || resp.status < 500) {
            nextStatus = 'online';
            message = `${rt.name} 探活成功（HTTP ${resp.status} · ${latencyMs}ms）`;
          } else {
            nextStatus = 'degraded';
            message = `${rt.name} 返回 HTTP ${resp.status}（${latencyMs}ms）`;
          }
        } catch {
          clearTimeout(timer);
          latencyMs = Date.now() - started;
          nextStatus = 'degraded';
          message = `${rt.name} 端点暂未响应 (${rt.endpoint})`;
        }
      } else {
        latencyMs = 8;
        nextStatus = rt.status === 'offline' ? 'online' : rt.status;
        message = `${rt.name} 控制面心跳已刷新 (${rt.protocol})`;
      }

      store.updateConfig((c) => {
        c.runtimes = c.runtimes.map((r) =>
          r.id === runtimeId
            ? { ...r, status: nextStatus, latencyMs, lastHeartbeat: '刚刚' }
            : r
        );
      });
      ctx.send(200, {
        ok: nextStatus === 'online' || nextStatus === 'busy',
        status: nextStatus,
        latencyMs,
        message,
        state: hydrate(ctx.sec!.tenantId),
      });
    },
    { requiredPermission: 'runtimes:manage', requiredScope: 'runtimes:manage' }
  );

  app.patch(
    '/api/runtimes/:id',
    async (ctx) => {
      const runtimeId = ctx.params.id;
      const body = (await ctx.jsonBody()) as Partial<RuntimeNode>;
      if (
        body.status !== undefined &&
        !['online', 'busy', 'degraded', 'offline'].includes(body.status as string)
      ) {
        return ctx.send(400, { error: 'status is not a supported runtime status' });
      }
      if (body.kind !== undefined && !['local-cli', 'acp', 'docker-sandbox', 'local-llm', 'remote-node', 'mcp-host'].includes(body.kind as string)) {
        return ctx.send(400, { error: 'kind is not a supported runtime kind' });
      }
      if (
        body.maxSlots !== undefined &&
        (typeof body.maxSlots !== 'number' || !Number.isInteger(body.maxSlots) || body.maxSlots < 1)
      ) {
        return ctx.send(400, { error: 'maxSlots must be a positive integer' });
      }
      if (
        body.latencyMs !== undefined &&
        (typeof body.latencyMs !== 'number' || !Number.isFinite(body.latencyMs) || body.latencyMs < 0)
      ) {
        return ctx.send(400, { error: 'latencyMs must be a finite non-negative number' });
      }
      for (const field of ['name', 'endpoint', 'defaultModel'] as const) {
        if (body[field] !== undefined && typeof body[field] !== 'string') {
          return ctx.send(400, { error: `${field} must be a string` });
        }
      }
      store.updateConfig((cfg) => {
        cfg.runtimes = cfg.runtimes.map((r) => {
          if (r.id !== runtimeId) return r;
          // Runtime identity and tenant ownership are server-managed.
          const { id: _id, tenantId: _tenantId, ...changes } = body;
          return { ...r, ...changes };
        });
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage', requiredScope: 'runtimes:manage' }
  );
}
