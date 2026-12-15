// src/services/tasks.js
import { apiFetch } from './api';

// --- Mappers: backend Task shape -> shape the UI components already expect ---

const PRIORITY_FROM_LEVEL = { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' };
const DUE_RANK = { Today: 0, Tomorrow: 1, 'This week': 2 };

// Turn an ISO deadline into the short label your TaskCard shows ("Today", etc.).
function formatDue(deadline) {
  if (!deadline) return 'No deadline';
  const d = new Date(deadline);
  const now = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const days = Math.round((startOf(d) - startOf(now)) / 86400000);
  if (days < 0) return 'Overdue';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days <= 7) return 'This week';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function mapMicroStep(step) {
  return {
    id: step.id,
    title: step.title,
    desc: step.description ?? '',
    minutes: step.estimatedMinutes,
    order: step.order,
    done: step.isCompleted,
  };
}

export function toLocalDateKey(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function taskDateKey(task) {
  return toLocalDateKey(task?.deadline || task?.createdAt);
}

// Maps one backend Task into the object your TaskCard / Focus read.
export function mapTask(task) {
  const steps = (task.microSteps ?? []).map(mapMicroStep);
  const due = formatDue(task.deadline);
  return {
    id: task.id,
    title: task.title,
    desc: task.description ?? '',
    category: task.category ?? 'Task',
    minutes: task.estimatedMinutes,
    due,
    dueRank: DUE_RANK[due] ?? 3,
    deadline: task.deadline ?? null, // raw ISO, for editing
    createdAt: task.createdAt ?? null,
    priority: PRIORITY_FROM_LEVEL[task.priorityLevel] ?? 'medium',
    priorityScore: task.priorityScore ?? null,
    plant: task.id, // Plant.jsx hashes this to pick an image
    steps,
    done: task.progress?.completedSteps ?? 0,
    totalSteps: task.progress?.totalSteps ?? steps.length,
    next: task.nextMicroStep?.title ?? 'All steps done',
    status: task.status,
    isCompleted: task.isCompleted,
    completedAt: task.completedAt ?? null,
    // keep accent consistent with the old mock palette by priority
    accent:
      task.priorityLevel === 'HIGH'
        ? 'var(--vermilion)'
        : task.priorityLevel === 'MEDIUM'
          ? 'var(--yellow)'
          : 'var(--green)',
  };
}

// --- API calls ---

// Task 1: Brain dump (supports text, links, and optional file uploads) -> returns { tasks, meta }.
export async function submitBrainDump(text, options = {}) {
  const opts = typeof options === 'string' ? { timezone: options } : options;
  const timezone = opts.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const files = opts.files ?? [];

  let body;
  if (files.length > 0) {
    const formData = new FormData();
    formData.append('text', text ?? '');
    if (timezone) formData.append('timezone', timezone);
    for (const file of files) {
      formData.append('files', file);
    }
    body = formData;
  } else {
    body = { text, ...(timezone ? { timezone } : {}) };
  }

  const payload = await apiFetch('/brain-dump', {
    method: 'POST',
    body,
  });
  return {
    tasks: (payload.data ?? []).map(mapTask),
    meta: payload.meta ?? null,
  };
}

// Task 2: list tasks (already mapped).
export async function listTasks(params = {}) {
  const query = new URLSearchParams(params).toString();
  const payload = await apiFetch(`/tasks${query ? `?${query}` : ''}`);
  return (payload.data ?? []).map(mapTask);
}

// Task 3: mark a task complete -> returns the updated task (mapped).
export async function completeTask(id) {
  const payload = await apiFetch(`/tasks/${id}/complete`, { method: 'PATCH' });
  return mapTask(payload.data);
}

export async function getTask(id) {
  const payload = await apiFetch(`/tasks/${id}`);
  return mapTask(payload.data);
}

// Edit a task (title / priorityScore / deadline). Returns the updated task.
export async function updateTask(id, fields) {
  const payload = await apiFetch(`/tasks/${id}`, { method: 'PATCH', body: fields });
  return mapTask(payload.data);
}

// Permanently delete a task.
export async function deleteTask(id) {
  await apiFetch(`/tasks/${id}`, { method: 'DELETE' });
}