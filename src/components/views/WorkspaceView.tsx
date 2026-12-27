import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronRight,
  Copy,
  FolderGit2,
  GitBranch,
  Hand,
  Kanban,
  List,
  MessageSquare,
  PauseCircle,
  PlayCircle,
  Plus,
  Send,
  ShieldAlert,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { CreateProjectInput, CreateTaskInput } from '../../engine/collaboration';
import { evaluateProjectBudget, hasPermission } from '../../engine/rbac';
import type {
  ApprovalActionType,
  PicaState,
  ProjectItem,
  TaskRiskLevel,
  TaskStatus,
} from '../../types/pica';
import { DiffCodeBlock } from '../ui/DiffCodeBlock';
import { Modal } from '../ui/Modal';

interface WorkspaceViewProps {
  state: PicaState;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (input: CreateProjectInput) => void;
  onUpdateProject: (projectId: string, patch: Partial<ProjectItem>) => void;
  onCreateTask: (input: CreateTaskInput) => void;
  onMoveTaskStatus: (taskId: string, status: TaskStatus) => void;
  onAddTaskComment: (taskId: string, content: string, authorKind?: 'human' | 'ai') => void;
  onDecideApproval: (
    approvalId: string,
    decision: 'approve' | 'reject' | 'takeover',
    note?: string
  ) => void;
  onCopyText: (text: string, label: string) => void;
}

const COLUMNS: { id: TaskStatus; label: string; dotColor: string }[] = [
  { id: 'backlog', label: '待排期 · Backlog', dotColor: 'var(--ink-muted)' },
  { id: 'in_progress', label: '人机协同中 · Running', dotColor: 'var(--cerulean)' },
  { id: 'awaiting_approval', label: '待人工审批 · HITL', dotColor: 'var(--ochre)' },
  { id: 'completed', label: '已验收合并 · Done', dotColor: 'var(--jade)' },
];

const STATUS_META: Record<TaskStatus, { label: string; dot: string; tagCls: string }> = {
  backlog: { label: '待排期', dot: 'var(--ink-muted)', tagCls: 'tag' },
  in_progress: { label: '协同中', dot: 'var(--cerulean)', tagCls: 'tag tag-cerulean' },
  awaiting_approval: { label: '待审批', dot: 'var(--ochre)', tagCls: 'tag tag-ochre' },
  changes_requested: { label: '需修改', dot: 'var(--cinnabar)', tagCls: 'tag tag-cinnabar' },
  completed: { label: '已完成', dot: 'var(--jade)', tagCls: 'tag tag-jade' },
};

const RISK_LABEL: Record<TaskRiskLevel, { text: string; cls: string }> = {
  high: { text: '高风险', cls: 'tag tag-cinnabar' },
  medium: { text: '中风险', cls: 'tag tag-ochre' },
  low: { text: '低风险', cls: 'tag tag-jade' },
};

const ACTION_LABEL: Record<ApprovalActionType, string> = {
  git_push: 'Git Push 受保护分支',
  prod_migration: '生产数据库迁移 DDL',
  shell_exec: '高权限 Shell / Sandbox 变更',
  secret_access: '敏感凭据域读取',
  budget_override: '项目预算超限放行',
};

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  state,
  onSelectProject,
  onCreateProject,
  onUpdateProject,
  onCreateTask,
  onMoveTaskStatus,
  onAddTaskComment,
  onDecideApproval,
  onCopyText,
}) => {
  const activeTenant = useMemo(
    () => state.tenants.find((t) => t.id === state.activeTenantId) ?? state.tenants[0],
    [state.tenants, state.activeTenantId]
  );

  const tenantProjects = useMemo(
    () => state.projects.filter((p) => p.tenantId === state.activeTenantId),
    [state.projects, state.activeTenantId]
  );

  const activeProject = useMemo(
    () =>
      tenantProjects.find((p) => p.id === state.activeProjectId) ?? tenantProjects[0],
    [tenantProjects, state.activeProjectId]
  );

  const projectTasks = useMemo(() => {
    const pid = activeProject?.id;
    return state.tasks.filter(
      (t) => t.tenantId === state.activeTenantId && (!pid || t.projectId === pid)
    );
  }, [state.tasks, state.activeTenantId, activeProject?.id]);

  const tenantApprovals = useMemo(
    () => state.approvals.filter((a) => a.tenantId === state.activeTenantId),
    [state.approvals, state.activeTenantId]
  );

  const pendingApprovals = useMemo(
    () => tenantApprovals.filter((a) => a.status === 'pending'),
    [tenantApprovals]
  );
  const resolvedApprovals = useMemo(
    () => tenantApprovals.filter((a) => a.status !== 'pending'),
    [tenantApprovals]
  );

  const tenantRuntimes = useMemo(
    () => state.runtimes.filter((r) => r.tenantId === state.activeTenantId),
    [state.runtimes, state.activeTenantId]
  );

  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'pending' | 'done'>('all');
  const [inspectorTaskId, setInspectorTaskId] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentAsAi, setCommentAsAi] = useState(false);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  // Modals
  const [showNewProject, setShowNewProject] = useState(false);
  const [projName, setProjName] = useState('');
  const [projKey, setProjKey] = useState('NEW');
  const [projRepo, setProjRepo] = useState('https://github.com/lurui1997/new-service');
  const [projDaily, setProjDaily] = useState(20);
  const [projMonthly, setProjMonthly] = useState(300);

  const [showNewTask, setShowNewTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskRisk, setTaskRisk] = useState<TaskRiskLevel>('medium');
  const [taskRuntimeId, setTaskRuntimeId] = useState(
    tenantRuntimes[0]?.id ?? state.runtimes[0]?.id ?? 'rt-claude-local'
  );
  const [taskActionType, setTaskActionType] = useState<ApprovalActionType>('shell_exec');

  const inspectorTask = useMemo(
    () =>
      inspectorTaskId
        ? state.tasks.find((t) => t.id === inspectorTaskId) ?? null
        : null,
    [state.tasks, inspectorTaskId]
  );

  useEffect(() => {
    if (!inspectorTaskId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectorTaskId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectorTaskId]);

  const filteredTasks = useMemo(() => {
    if (statusFilter === 'all') return projectTasks;
    if (statusFilter === 'active') {
      return projectTasks.filter(
        (t) =>
          t.status === 'in_progress' ||
          t.status === 'changes_requested' ||
          t.status === 'backlog'
      );
    }
    if (statusFilter === 'pending') {
      return projectTasks.filter((t) => t.status === 'awaiting_approval');
    }
    return projectTasks.filter((t) => t.status === 'completed');
  }, [projectTasks, statusFilter]);

  const canWriteProjects = hasPermission(state.activeRole, 'projects:write');
  const canWriteTasks = hasPermission(state.activeRole, 'tasks:write');
  const canDecideHitl = hasPermission(state.activeRole, 'approvals:decide');

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    onCreateProject({
      name: projName,
      key: projKey,
      description: '人机协同与多运行时研发工作区',
      repoUrl: projRepo,
      defaultBranch: 'main',
      workdir: `/workspace/${projKey.toLowerCase()}`,
      routingGroupId: state.groups[0]?.id ?? 'coding-intent',
      dailyBudgetUsd: projDaily,
      monthlyBudgetUsd: projMonthly,
      leadHuman: 'Lin Chen',
    });
    setProjName('');
    setShowNewProject(false);
  };

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !activeProject) return;
    onCreateTask({
      projectId: activeProject.id,
      title: taskTitle,
      description: taskDesc,
      riskLevel: taskRisk,
      humanOwner: activeProject.leadHuman,
      runtimeId: taskRuntimeId || tenantRuntimes[0]?.id || 'rt-claude-local',
      actionType: taskActionType,
    });
    setTaskTitle('');
    setTaskDesc('');
    setShowNewTask(false);
  };

  const handleSendComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectorTask || !commentText.trim()) return;
    onAddTaskComment(inspectorTask.id, commentText, commentAsAi ? 'ai' : 'human');
    setCommentText('');
  };

  return (
    <div className="view-stage">
      {/* Editorial Hero */}
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">人机协作，各司其职。</h1>
          <p className="page-hero-desc">
            在隔离项目与 Git Worktree 边界内分派多运行时任务；常规改动自由推进，高风险变更经人工审阅 Diff 后签字放行或随时接管。
          </p>
        </div>
        <div className="page-hero-actions">
          <button
            id="btn-new-project"
            className="btn"
            onClick={() => setShowNewProject(true)}
            disabled={!canWriteProjects}
            title={canWriteProjects ? '新建隔离项目空间' : `角色 ${state.activeRole} 无权限创建项目`}
          >
            <FolderGit2 size={14} />
            <span>新建项目</span>
          </button>
          <button
            id="btn-new-task"
            className="btn btn-primary"
            onClick={() => {
              setTaskRuntimeId(tenantRuntimes[0]?.id ?? state.runtimes[0]?.id ?? '');
              setShowNewTask(true);
            }}
            disabled={!canWriteTasks || !activeProject}
          >
            <Plus size={14} />
            <span>新建协作任务</span>
          </button>
        </div>
      </div>

      {/* Architectural Project Ribbon (Projects + Inline Budget Guardrail) */}
      <div className="project-ribbon" role="list" aria-label="项目工作区列表">
        {tenantProjects.map((proj) => {
          const isSelected = activeProject?.id === proj.id;
          const budget = evaluateProjectBudget(proj, activeTenant);
          const pct = Math.min(100, budget.dailyPct);
          const barCls = budget.blocked || pct >= 95 ? 'danger' : pct >= 75 ? 'warn' : '';
          return (
            <div
              key={proj.id}
              id={`project-card-${proj.id}`}
              role="listitem"
              className={`project-ribbon-item ${isSelected ? 'active' : ''}`}
              onClick={() => onSelectProject(proj.id)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <span className="tag tag-mono tag-accent">{proj.key}</span>
                  <strong
                    style={{
                      fontSize: 13.5,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {proj.name}
                  </strong>
                </div>
                <span className={`tag ${proj.status === 'active' ? 'tag-jade' : 'tag-cinnabar'}`}>
                  {proj.status === 'active' ? '运行中' : '已熔断'}
                </span>
              </div>

              <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
                {proj.description}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 11.5,
                  color: 'var(--ink-muted)',
                  gap: 8,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <GitBranch size={12} /> {proj.defaultBranch} · {proj.leadHuman}
                </span>
                <span className="tabular mono" style={{ fontSize: 11 }}>
                  今日 ${proj.spendTodayUsd.toFixed(2)} / ${proj.dailyBudgetUsd} · 月 ${proj.spendMonthUsd.toFixed(0)}/${proj.monthlyBudgetUsd}
                </span>
              </div>

              <div className="budget-bar-track">
                <div className={`budget-bar-fill ${barCls}`} style={{ width: `${pct}%` }} />
              </div>

              {isSelected ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    marginTop: 'auto',
                    paddingTop: 4,
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="tag tag-mono">路由池: {proj.routingGroupId}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {canWriteProjects && (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          onUpdateProject(proj.id, {
                            status: proj.status === 'active' ? 'paused' : 'active',
                          })
                        }
                      >
                        {proj.status === 'active' ? (
                          <>
                            <PauseCircle size={12} /> 熔断暂停
                          </>
                        ) : (
                          <>
                            <PlayCircle size={12} /> 恢复运行
                          </>
                        )}
                      </button>
                    )}
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        onCopyText(
                          `export PICA_PROJECT=${proj.id} PICA_TENANT=${proj.tenantId}`,
                          `已复制项目上下文环境变量 (${proj.key})`
                        )
                      }
                      title="复制项目上下文环境变量"
                    >
                      <Copy size={12} /> Env
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    marginTop: 'auto',
                    paddingTop: 4,
                    minHeight: 28,
                  }}
                >
                  <span className="tag tag-mono">路由池: {proj.routingGroupId}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    切换至工作区 →
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Main Split Workbench: Left Task Ledger (List/Board) | Right HITL Approval Gate */}
      <div className="workspace-grid">
        <div className="surface-card">
          <div className="surface-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h2 className="surface-card-title">
                协作任务账本 · {activeProject?.name ?? '全部项目'}
              </h2>
              <div className="surface-card-sub">
                点击任意任务展开右侧抽屉，查看独立 Worktree 与人机协同对话
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {viewMode === 'list' && (
                <div className="segmented" role="group" aria-label="状态筛选">
                  {(
                    [
                      ['all', `全部 ${projectTasks.length}`],
                      ['active', '推进中'],
                      ['pending', '待审批'],
                      ['done', '已完成'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      className={`segmented-btn ${statusFilter === id ? 'active' : ''}`}
                      onClick={() => setStatusFilter(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              <div className="segmented" role="group" aria-label="切换列表或看板视图">
                <button
                  id="btn-view-list"
                  className={`segmented-btn ${viewMode === 'list' ? 'active' : ''}`}
                  onClick={() => setViewMode('list')}
                  title="精炼列表视图"
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <List size={13} /> 列表
                  </span>
                </button>
                <button
                  id="btn-view-board"
                  className={`segmented-btn ${viewMode === 'board' ? 'active' : ''}`}
                  onClick={() => setViewMode('board')}
                  title="四列状态看板"
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Kanban size={13} /> 看板
                  </span>
                </button>
              </div>
            </div>
          </div>

          {viewMode === 'list' ? (
            <div className="task-ledger">
              {filteredTasks.map((t) => {
                const rt = state.runtimes.find((r) => r.id === t.runtimeId);
                const st = STATUS_META[t.status];
                const risk = RISK_LABEL[t.riskLevel];
                const isOpen = inspectorTaskId === t.id;
                return (
                  <button
                    key={t.id}
                    id={`task-card-${t.id}`}
                    className={`task-ledger-row ${isOpen ? 'active' : ''}`}
                    onClick={() => setInspectorTaskId(t.id)}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="status-dot" style={{ background: st.dot }} />
                        <span className="task-ledger-title">{t.title}</span>
                        <span className={risk.cls}>{risk.text}</span>
                      </div>
                      <div className="task-ledger-meta">
                        <span className="mono">{t.branchName}</span>
                        <span>·</span>
                        <span>{rt?.name ?? t.runtimeId}</span>
                        <span>·</span>
                        <span>责任人 {t.humanOwner}</span>
                        <span>·</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <MessageSquare size={11} /> {t.comments.length}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className={st.tagCls}>{st.label}</span>
                      <span className="mono tabular" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        ${t.estimatedCostUsd.toFixed(2)}
                      </span>
                      <ChevronRight size={14} color="var(--ink-muted)" />
                    </div>
                  </button>
                );
              })}

              {filteredTasks.length === 0 && (
                <div style={{ padding: '42px 20px', textAlign: 'center', color: 'var(--ink-muted)', fontSize: 13 }}>
                  当前筛选条件下暂无协作任务，可点击右上角「新建协作任务」派发给任意运行时。
                </div>
              )}
            </div>
          ) : (
            <div className="kanban-scroll-board">
              {COLUMNS.map((col) => {
                const colTasks = projectTasks.filter((t) =>
                  col.id === 'in_progress'
                    ? t.status === 'in_progress' || t.status === 'changes_requested'
                    : t.status === col.id
                );
                return (
                  <div key={col.id} className="kanban-scroll-col">
                    <div className="kanban-col-head">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="status-dot" style={{ background: col.dotColor }} />
                        <span>{col.label}</span>
                      </span>
                      <span className="tag tabular">{colTasks.length}</span>
                    </div>
                    {colTasks.map((t) => {
                      const rt = state.runtimes.find((r) => r.id === t.runtimeId);
                      const risk = RISK_LABEL[t.riskLevel];
                      return (
                        <button
                          key={t.id}
                          id={`board-card-${t.id}`}
                          className={`task-card ${inspectorTaskId === t.id ? 'selected' : ''}`}
                          onClick={() => setInspectorTaskId(t.id)}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                            <span className={risk.cls}>{risk.text}</span>
                            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                              ${t.estimatedCostUsd.toFixed(2)}
                            </span>
                          </div>
                          <div className="task-card-title">{t.title}</div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                            {t.branchName}
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                            <span>{rt?.name ?? t.runtimeId}</span>
                            <span>{t.humanOwner}</span>
                          </div>
                        </button>
                      );
                    })}
                    {colTasks.length === 0 && (
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '20px 6px', textAlign: 'center' }}>
                        暂无任务
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: HITL Approval Gate */}
        <div className="surface-card">
          <div className="surface-card-header">
            <div>
              <h2 className="surface-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <ShieldAlert size={16} color="var(--ochre)" />
                <span>HITL 高风险审批门</span>
              </h2>
              <div className="surface-card-sub">
                仅 Owner / Admin / Maintainer 可签字放行或接管
              </div>
            </div>
            <span className={`tag ${pendingApprovals.length > 0 ? 'tag-ochre' : 'tag-jade'}`}>
              {pendingApprovals.length > 0 ? `${pendingApprovals.length} 待审` : '全部清空'}
            </span>
          </div>

          <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {pendingApprovals.length === 0 && (
              <div
                style={{
                  padding: '22px 14px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-surface-subtle)',
                  textAlign: 'center',
                  fontSize: 12.5,
                  color: 'var(--ink-secondary)',
                }}
              >
                当前租户所有高风险变更均已审结。新建「高风险」任务将自动触发审批拦截。
              </div>
            )}

            {pendingApprovals.map((apr) => (
              <div key={apr.id} id={`approval-card-${apr.id}`} className="approval-card pending">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="tag tag-mono">{ACTION_LABEL[apr.actionType]}</span>
                  <span className="tag tag-ochre">待人工审批</span>
                </div>

                <div style={{ fontSize: 13.5, fontWeight: 650, letterSpacing: '-0.01em' }}>
                  {apr.title}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
                  {apr.summary}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  发起运行时：{apr.runtimeName} · {apr.requestedAt}
                </div>

                <DiffCodeBlock diff={apr.diffPreview} compact />

                <input
                  className="input"
                  placeholder="填写审批意见或交接说明（可选）…"
                  value={decisionNotes[apr.id] ?? ''}
                  onChange={(e) =>
                    setDecisionNotes((prev) => ({ ...prev, [apr.id]: e.target.value }))
                  }
                  disabled={!canDecideHitl}
                />

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    id={`btn-approve-${apr.id}`}
                    className="btn btn-sm btn-accent"
                    onClick={() => onDecideApproval(apr.id, 'approve', decisionNotes[apr.id])}
                  >
                    <CheckCircle2 size={13} />
                    <span>批准放行</span>
                  </button>
                  <button
                    id={`btn-reject-${apr.id}`}
                    className="btn btn-sm"
                    onClick={() => onDecideApproval(apr.id, 'reject', decisionNotes[apr.id])}
                  >
                    <XCircle size={13} />
                    <span>打回修改</span>
                  </button>
                  <button
                    id={`btn-takeover-${apr.id}`}
                    className="btn btn-sm"
                    onClick={() => onDecideApproval(apr.id, 'takeover', decisionNotes[apr.id])}
                  >
                    <Hand size={13} />
                    <span>人工接管</span>
                  </button>
                </div>

                {!canDecideHitl && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--ochre)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <AlertTriangle size={12} />
                    <span>
                      当前角色 ({state.activeRole}) 缺少 approvals:decide，点击将演示 RBAC 拒绝拦截。
                    </span>
                  </div>
                )}
              </div>
            ))}

            {resolvedApprovals.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: 'var(--ink-muted)',
                    marginBottom: 8,
                    letterSpacing: '0.03em',
                  }}
                >
                  近期已审结记录 ({resolvedApprovals.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {resolvedApprovals.slice(0, 4).map((apr) => (
                    <div
                      key={apr.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-surface-subtle)',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 3 }}>
                        <strong style={{ color: 'var(--ink-primary)' }}>{apr.title}</strong>
                        <span
                          className={`tag ${
                            apr.status === 'approved'
                              ? 'tag-jade'
                              : apr.status === 'rejected'
                                ? 'tag-cinnabar'
                                : 'tag-cerulean'
                          }`}
                        >
                          {apr.status === 'approved'
                            ? '已批准'
                            : apr.status === 'rejected'
                              ? '已打回'
                              : '已接管'}
                        </span>
                      </div>
                      <div style={{ color: 'var(--ink-muted)', fontSize: 11.5 }}>
                        {apr.decidedBy} · {apr.decidedAt} — {apr.decisionNote}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Slide-Over Task Inspector Drawer */}
      {inspectorTask && (
        <>
          <div className="inspector-backdrop" onClick={() => setInspectorTaskId(null)} />
          <aside
            className="inspector-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={inspectorTask.title}
          >
            <div className="modal-header">
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                  <span className={RISK_LABEL[inspectorTask.riskLevel].cls}>
                    {RISK_LABEL[inspectorTask.riskLevel].text}
                  </span>
                  <span className={STATUS_META[inspectorTask.status].tagCls}>
                    {STATUS_META[inspectorTask.status].label}
                  </span>
                </div>
                <h3 className="modal-title">{inspectorTask.title}</h3>
                <div className="modal-subtitle mono">{inspectorTask.branchName}</div>
              </div>
              <button
                className="btn btn-icon btn-ghost"
                onClick={() => setInspectorTaskId(null)}
                aria-label="关闭任务抽屉"
              >
                <X size={16} />
              </button>
            </div>

            <div className="inspector-body">
              <div
                style={{
                  padding: '11px 13px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-surface-subtle)',
                  fontSize: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <div>
                  <span style={{ color: 'var(--ink-muted)' }}>Worktree：</span>
                  <span className="mono">{inspectorTask.worktreePath}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <span>
                    <span style={{ color: 'var(--ink-muted)' }}>人类责任人：</span>
                    <strong>{inspectorTask.humanOwner}</strong>
                  </span>
                  <span>
                    <span style={{ color: 'var(--ink-muted)' }}>预估成本：</span>
                    <strong className="mono tabular">${inspectorTask.estimatedCostUsd.toFixed(2)}</strong>
                  </span>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink-muted)', marginBottom: 6 }}>
                  状态流转
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(['backlog', 'in_progress', 'awaiting_approval', 'completed'] as TaskStatus[]).map(
                    (st) => (
                      <button
                        key={st}
                        className={`btn btn-sm ${inspectorTask.status === st ? 'btn-accent' : ''}`}
                        disabled={!canWriteTasks || inspectorTask.status === st}
                        onClick={() => onMoveTaskStatus(inspectorTask.id, st)}
                      >
                        {STATUS_META[st].label}
                      </button>
                    )
                  )}
                </div>
              </div>

              <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)', lineHeight: 1.6 }}>
                {inspectorTask.description}
              </p>

              <div>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    marginBottom: 9,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <MessageSquare size={14} />
                  <span>人类 ↔ AI 运行时协同时间线 ({inspectorTask.comments.length})</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {inspectorTask.comments.map((c) => (
                    <div key={c.id} className={`comment-bubble ${c.authorKind}`}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          marginBottom: 4,
                          fontSize: 11.5,
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                          {c.authorKind === 'ai' ? <Bot size={13} /> : <UserCheck size={13} />}
                          {c.author}
                          <span className="tag">{c.roleLabel}</span>
                        </span>
                        <span style={{ color: 'var(--ink-muted)' }}>{c.timestamp}</span>
                      </div>
                      <div>{c.content}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <form className="inspector-footer" onSubmit={handleSendComment}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  id="input-task-comment"
                  className="input"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="输入指令批注或审查交接意见，回车发送…"
                  disabled={!canWriteTasks}
                />
                <button
                  type="button"
                  className={`btn btn-sm ${commentAsAi ? 'btn-accent' : ''}`}
                  onClick={() => setCommentAsAi((v) => !v)}
                  title="切换以人类工程师或 AI 运行时身份模拟回复"
                >
                  {commentAsAi ? 'AI' : '人类'}
                </button>
                <button
                  id="btn-send-comment"
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={!canWriteTasks || !commentText.trim()}
                >
                  <Send size={13} />
                </button>
              </div>
            </form>
          </aside>
        </>
      )}

      {/* Create Project Modal */}
      <Modal
        open={showNewProject}
        title="新建隔离项目空间"
        subtitle={`归属租户：${activeTenant?.name ?? state.activeTenantId}`}
        onClose={() => setShowNewProject(false)}
      >
        <form onSubmit={handleCreateProject} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <input
            className="input"
            placeholder="项目名称，如：Zero-Trust Proxy v2"
            value={projName}
            onChange={(e) => setProjName(e.target.value)}
            required
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
            <input
              className="input"
              placeholder="缩写 Key (如 ZTP)"
              value={projKey}
              onChange={(e) => setProjKey(e.target.value)}
            />
            <input
              className="input"
              placeholder="Git 仓库地址"
              value={projRepo}
              onChange={(e) => setProjRepo(e.target.value)}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              日预算上限 (USD)
              <input
                className="input"
                type="number"
                min={1}
                value={projDaily}
                onChange={(e) => setProjDaily(Number(e.target.value))}
              />
            </label>
            <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              月预算上限 (租户封顶 ${activeTenant?.securityPolicy.maxMonthlyBudgetUsd})
              <input
                className="input"
                type="number"
                min={10}
                value={projMonthly}
                onChange={(e) => setProjMonthly(Number(e.target.value))}
              />
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" onClick={() => setShowNewProject(false)}>
              取消
            </button>
            <button type="submit" className="btn btn-primary">
              创建项目
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Collab Task Modal */}
      <Modal
        open={showNewTask}
        title="新建人机协作任务"
        subtitle={`目标项目：${activeProject?.name ?? ''}`}
        onClose={() => setShowNewTask(false)}
      >
        <form onSubmit={handleCreateTask} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <input
            className="input"
            placeholder="任务标题（如：重构多租户令牌刷新逻辑）"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            required
          />
          <textarea
            className="textarea"
            rows={3}
            placeholder="说明背景、约束与验收标准…"
            value={taskDesc}
            onChange={(e) => setTaskDesc(e.target.value)}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              目标 AI 运行时
              <select
                className="select"
                value={taskRuntimeId}
                onChange={(e) => setTaskRuntimeId(e.target.value)}
              >
                {tenantRuntimes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.kind})
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              风险等级
              <select
                className="select"
                value={taskRisk}
                onChange={(e) => setTaskRisk(e.target.value as TaskRiskLevel)}
              >
                <option value="low">低风险 · 直接在 Worktree 执行</option>
                <option value="medium">中风险 · 执行后常规审查</option>
                <option value="high">高风险 · 自动挂起 HITL 审批门</option>
              </select>
            </label>
          </div>
          {taskRisk === 'high' && (
            <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              高风险动作类别
              <select
                className="select"
                value={taskActionType}
                onChange={(e) => setTaskActionType(e.target.value as ApprovalActionType)}
              >
                <option value="shell_exec">高权限 Shell / Sandbox 执行</option>
                <option value="git_push">Git Push 受保护分支</option>
                <option value="prod_migration">生产数据库迁移 DDL</option>
                <option value="secret_access">跨服务密钥访问</option>
              </select>
            </label>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" onClick={() => setShowNewTask(false)}>
              取消
            </button>
            <button type="submit" className="btn btn-primary">
              派发任务
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
