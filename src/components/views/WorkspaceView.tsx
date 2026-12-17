import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  FolderGit2,
  GitBranch,
  Hand,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  UserCheck,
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

const COLUMNS: { id: TaskStatus; label: string; tagClass: string }[] = [
  { id: 'backlog', label: '待排期 · Backlog', tagClass: 'tag' },
  { id: 'in_progress', label: '人机协同中 · Running', tagClass: 'tag tag-cerulean' },
  { id: 'awaiting_approval', label: '待人工审批 · HITL Gate', tagClass: 'tag tag-ochre' },
  { id: 'completed', label: '已验收合并 · Done', tagClass: 'tag tag-jade' },
];

const RISK_LABEL: Record<TaskRiskLevel, { text: string; cls: string }> = {
  high: { text: '高风险 (须审批)', cls: 'tag tag-cinnabar' },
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

  const tenantRuntimes = useMemo(
    () => state.runtimes.filter((r) => r.tenantId === state.activeTenantId),
    [state.runtimes, state.activeTenantId]
  );

  const [selectedTaskId, setSelectedTaskId] = useState<string>(
    projectTasks[0]?.id ?? state.tasks[0]?.id ?? ''
  );
  const selectedTask = useMemo(
    () =>
      projectTasks.find((t) => t.id === selectedTaskId) ??
      projectTasks[0] ??
      null,
    [projectTasks, selectedTaskId]
  );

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

  const canWriteProjects = hasPermission(state.activeRole, 'projects:write');
  const canWriteTasks = hasPermission(state.activeRole, 'tasks:write');
  const canDecideHitl = hasPermission(state.activeRole, 'approvals:decide');

  const budgetStatus = evaluateProjectBudget(activeProject, activeTenant);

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
    if (!selectedTask || !commentText.trim()) return;
    onAddTaskComment(selectedTask.id, commentText, commentAsAi ? 'ai' : 'human');
    setCommentText('');
  };

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">人机协作与项目管理</h1>
          <p className="page-hero-desc">
            以项目与隔离 Git Worktree 为边界，将编码、架构与测试任务分派至多运行时节点；高风险变更自动挂起 HITL 审批门，由人类审阅 Diff 后批准放行或接管。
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

      {/* KPI Metrics Strip */}
      <div className="metrics-strip">
        <div className="metric-cell">
          <div className="metric-label">
            <span>当前租户项目</span>
            <span className="tag">{activeTenant?.tier === 'regulated' ? '强合规域' : '研发域'}</span>
          </div>
          <div className="metric-value tabular">{tenantProjects.length}</div>
          <div className="metric-note">{activeTenant?.name}</div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>协作任务进度</span>
            <span className="tag tag-cerulean">Worktree 隔离</span>
          </div>
          <div className="metric-value tabular">{projectTasks.length}</div>
          <div className="metric-note">
            进行中 {projectTasks.filter((t) => t.status === 'in_progress').length} · 已完成{' '}
            {projectTasks.filter((t) => t.status === 'completed').length}
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>HITL 待审批门禁</span>
            <span className={`tag ${pendingApprovals.length > 0 ? 'tag-ochre' : 'tag-jade'}`}>
              {pendingApprovals.length > 0 ? '需人工复核' : '全部清空'}
            </span>
          </div>
          <div className="metric-value tabular">{pendingApprovals.length}</div>
          <div className="metric-note">
            审批权限：{canDecideHitl ? '当前角色可审批' : `${state.activeRole} 仅可浏览`}
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>当前项目日预算</span>
            <span className={`tag ${budgetStatus.blocked ? 'tag-cinnabar' : 'tag-jade'}`}>
              {budgetStatus.dailyPct}% 已消耗
            </span>
          </div>
          <div className="metric-value tabular">
            ${activeProject?.spendTodayUsd.toFixed(2) ?? '0.00'}
          </div>
          <div className="metric-note">
            日上限 ${activeProject?.dailyBudgetUsd ?? 0} · 月 ${activeProject?.spendMonthUsd.toFixed(1) ?? '0'} / ${activeProject?.monthlyBudgetUsd ?? 0}
          </div>
        </div>
      </div>

      {/* Project Selector Cards */}
      <div className="project-strip">
        {tenantProjects.map((proj) => {
          const isSelected = activeProject?.id === proj.id;
          const pct =
            proj.dailyBudgetUsd > 0
              ? Math.min(100, Math.round((proj.spendTodayUsd / proj.dailyBudgetUsd) * 100))
              : 0;
          const barCls = pct >= 95 ? 'danger' : pct >= 75 ? 'warn' : '';
          return (
            <div
              key={proj.id}
              id={`project-card-${proj.id}`}
              className={`project-pill-card ${isSelected ? 'active' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => onSelectProject(proj.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onSelectProject(proj.id);
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <span className="tag tag-mono tag-accent">{proj.key}</span>
                  <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--ink-muted)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <GitBranch size={12} /> {proj.defaultBranch} · 负责人 {proj.leadHuman}
                </span>
                <span className="tabular">
                  ${proj.spendTodayUsd.toFixed(2)} / ${proj.dailyBudgetUsd}
                </span>
              </div>
              <div className="budget-bar-track">
                <div className={`budget-bar-fill ${barCls}`} style={{ width: `${pct}%` }} />
              </div>
              {isSelected && canWriteProjects && (
                <div
                  style={{ display: 'flex', gap: 6, marginTop: 2 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      onUpdateProject(proj.id, {
                        status: proj.status === 'active' ? 'paused' : 'active',
                      })
                    }
                  >
                    {proj.status === 'active' ? '手动熔断暂停' : '解除暂停'}
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      onCopyText(
                        `export PICA_PROJECT=${proj.id} PICA_TENANT=${proj.tenantId}`,
                        `已复制项目环境变量 (${proj.key})`
                      )
                    }
                  >
                    复制上下文 Env
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Main Split Workspace: Left Kanban + Task Timeline | Right HITL Approval Queue */}
      <div className="workspace-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Collaboration Kanban Board */}
          <div className="surface-card">
            <div className="surface-card-header">
              <div>
                <h2 className="surface-card-title">
                  人机协作看板 · {activeProject?.name ?? '未选择项目'}
                </h2>
                <div className="surface-card-sub">
                  点击卡片查看工作树路径、人类↔AI 交互记录与状态流转
                </div>
              </div>
              <span className="tag tag-mono">路由池: {activeProject?.routingGroupId}</span>
            </div>
            <div className="surface-card-body">
              <div className="kanban-board-scroll">
              <div className="kanban-grid">
                {COLUMNS.map((col) => {
                  const colTasks = projectTasks.filter((t) =>
                    col.id === 'in_progress'
                      ? t.status === 'in_progress' || t.status === 'changes_requested'
                      : t.status === col.id
                  );
                  return (
                    <div key={col.id} className="kanban-col">
                      <div className="kanban-col-head">
                        <span>{col.label}</span>
                        <span className={col.tagClass}>{colTasks.length}</span>
                      </div>
                      {colTasks.map((t) => {
                        const rt = state.runtimes.find((r) => r.id === t.runtimeId);
                        const risk = RISK_LABEL[t.riskLevel];
                        const isSel = selectedTask?.id === t.id;
                        return (
                          <button
                            key={t.id}
                            id={`task-card-${t.id}`}
                            className={`task-card ${isSel ? 'selected' : ''}`}
                            onClick={() => setSelectedTaskId(t.id)}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                              <span className={risk.cls}>{risk.text}</span>
                              {t.status === 'changes_requested' && (
                                <span className="tag tag-cinnabar">已打回修改</span>
                              )}
                            </div>
                            <div className="task-card-title">{t.title}</div>
                            <div style={{ fontSize: 11, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
                              {t.branchName}
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-secondary)' }}>
                              <span>{rt?.name ?? t.runtimeId}</span>
                              <span>{t.humanOwner}</span>
                            </div>
                          </button>
                        );
                      })}
                      {colTasks.length === 0 && (
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '14px 4px', textAlign: 'center' }}>
                          暂无任务
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              </div>
            </div>
          </div>

          {/* Selected Task Detail & Human-AI Timeline */}
          {selectedTask && (
            <div className="surface-card">
              <div className="surface-card-header">
                <div style={{ minWidth: 0 }}>
                  <h2 className="surface-card-title">{selectedTask.title}</h2>
                  <div className="surface-card-sub" style={{ fontFamily: 'var(--font-mono)' }}>
                    Worktree: {selectedTask.worktreePath} · 预估成本 ${selectedTask.estimatedCostUsd.toFixed(2)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(['backlog', 'in_progress', 'awaiting_approval', 'completed'] as TaskStatus[]).map(
                    (st) => (
                      <button
                        key={st}
                        className={`btn btn-sm ${selectedTask.status === st ? 'btn-accent' : ''}`}
                        disabled={!canWriteTasks || selectedTask.status === st}
                        onClick={() => onMoveTaskStatus(selectedTask.id, st)}
                      >
                        {st === 'backlog'
                          ? '待排期'
                          : st === 'in_progress'
                            ? '进行中'
                            : st === 'awaiting_approval'
                              ? '送审'
                              : '完成'}
                      </button>
                    )
                  )}
                </div>
              </div>
              <div className="surface-card-body">
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--ink-secondary)' }}>
                  {selectedTask.description}
                </p>

                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    marginBottom: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <MessageSquare size={14} />
                  <span>人类 ↔ AI 运行时协同时间线 ({selectedTask.comments.length})</span>
                </div>

                <div className="comment-timeline">
                  {selectedTask.comments.map((c) => (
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

                <form
                  onSubmit={handleSendComment}
                  style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}
                >
                  <input
                    id="input-task-comment"
                    className="input"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="发送批注给运行时，或记录审查交接结论…"
                    disabled={!canWriteTasks}
                  />
                  <button
                    type="button"
                    className={`btn btn-sm ${commentAsAi ? 'btn-accent' : ''}`}
                    onClick={() => setCommentAsAi((v) => !v)}
                    title="切换以人类工程师或 AI 运行时身份模拟回复"
                  >
                    {commentAsAi ? '身份: AI' : '身份: 人类'}
                  </button>
                  <button
                    id="btn-send-comment"
                    type="submit"
                    className="btn btn-primary"
                    disabled={!canWriteTasks || !commentText.trim()}
                  >
                    <Send size={13} />
                    <span>发送</span>
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: HITL Approval Queue */}
        <div className="surface-card">
          <div className="surface-card-header">
            <div>
              <h2 className="surface-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <ShieldAlert size={16} color="var(--ochre)" />
                <span>HITL 高风险审批队列</span>
              </h2>
              <div className="surface-card-sub">
                仅 Owner / Admin / Maintainer 可执行批准、打回或人工接管
              </div>
            </div>
            <span className="tag tag-ochre">{pendingApprovals.length} 待审</span>
          </div>

          <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {tenantApprovals.map((apr) => {
              const isPending = apr.status === 'pending';
              return (
                <div
                  key={apr.id}
                  id={`approval-card-${apr.id}`}
                  className={`approval-card ${isPending ? 'pending' : ''}`}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span className="tag tag-mono">{ACTION_LABEL[apr.actionType]}</span>
                    {apr.status === 'pending' && <span className="tag tag-ochre">待人工审批</span>}
                    {apr.status === 'approved' && <span className="tag tag-jade">已批准放行</span>}
                    {apr.status === 'rejected' && <span className="tag tag-cinnabar">已打回修改</span>}
                    {apr.status === 'taken_over' && <span className="tag tag-cerulean">人类已接管</span>}
                  </div>

                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{apr.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{apr.summary}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    来源运行时：{apr.runtimeName} · 申请时间：{apr.requestedAt}
                  </div>

                  <div className="diff-mini-preview">{apr.diffPreview}</div>

                  {isPending ? (
                    <>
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
                          onClick={() =>
                            onDecideApproval(apr.id, 'approve', decisionNotes[apr.id])
                          }
                        >
                          <CheckCircle2 size={13} />
                          <span>批准放行</span>
                        </button>
                        <button
                          id={`btn-reject-${apr.id}`}
                          className="btn btn-sm"
                          onClick={() =>
                            onDecideApproval(apr.id, 'reject', decisionNotes[apr.id])
                          }
                        >
                          <XCircle size={13} />
                          <span>打回修改</span>
                        </button>
                        <button
                          id={`btn-takeover-${apr.id}`}
                          className="btn btn-sm"
                          onClick={() =>
                            onDecideApproval(apr.id, 'takeover', decisionNotes[apr.id])
                          }
                        >
                          <Hand size={13} />
                          <span>人工接管</span>
                        </button>
                      </div>
                      {!canDecideHitl && (
                        <div style={{ fontSize: 11.5, color: 'var(--ochre)', display: 'flex', alignItems: 'center', gap: 5 }}>
                          <AlertTriangle size={12} />
                          <span>
                            当前角色 ({state.activeRole}) 缺少 approvals:decide，点击将触发 RBAC 拒绝拦截演示。
                          </span>
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      裁决人：{apr.decidedBy} · {apr.decidedAt} — {apr.decisionNote}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Create Project Modal */}
      {showNewProject && (
        <div className="modal-backdrop" onClick={() => setShowNewProject(false)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 480, padding: 20 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>新建协作项目 ({activeTenant?.slug})</h3>
            <form onSubmit={handleCreateProject} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
                <label style={{ fontSize: 12 }}>
                  日预算上限 (USD)
                  <input
                    className="input"
                    type="number"
                    min={1}
                    value={projDaily}
                    onChange={(e) => setProjDaily(Number(e.target.value))}
                  />
                </label>
                <label style={{ fontSize: 12 }}>
                  月预算上限 (租户上限 ${activeTenant?.securityPolicy.maxMonthlyBudgetUsd})
                  <input
                    className="input"
                    type="number"
                    min={10}
                    value={projMonthly}
                    onChange={(e) => setProjMonthly(Number(e.target.value))}
                  />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowNewProject(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  创建项目
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Collab Task Modal */}
      {showNewTask && (
        <div className="modal-backdrop" onClick={() => setShowNewTask(false)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 500, padding: 20 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>
              新建人机协作任务 ({activeProject?.name})
            </h3>
            <form onSubmit={handleCreateTask} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
                <label style={{ fontSize: 12 }}>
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
                <label style={{ fontSize: 12 }}>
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
                <label style={{ fontSize: 12 }}>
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
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowNewTask(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  派发任务
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
