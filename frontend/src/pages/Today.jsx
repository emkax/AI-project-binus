import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Flag, Calendar, ChevronDown, X } from 'lucide-react';
import Header from '../components/Header';
import CalendarPanel from '../components/CalendarPanel';
import AiPanel from '../components/AiPanel';
import TaskCard from '../components/TaskCard';
import Spinner from '../components/Spinner';
import ConfirmDialog from '../components/ConfirmDialog';
import { listTasks, submitBrainDump, completeTask, updateTask, deleteTask, taskDateKey } from '../services/tasks';
import { ApiError } from '../services/api';
import './Today.css';

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
const isTaskDone = (t) => t.isCompleted || t.status === 'COMPLETED';

function formatFilterDate(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function Today() {
  const navigate = useNavigate();
  const [tasks, setTasks] = useState([]);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('due');
  const [selectedDate, setSelectedDate] = useState(null);

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [completingId, setCompletingId] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [taskToDelete, setTaskToDelete] = useState(null); 

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await listTasks({ limit: '100' });
        if (active) setTasks(data);
      } catch (err) {
        if (active) setError(err instanceof ApiError ? err.message : 'Could not load tasks.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const handleBrainDump = async (payload) => {
    const text = typeof payload === 'string' ? payload : (payload?.text ?? '');
    const files = typeof payload === 'string' ? [] : (payload?.files ?? []);
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const { tasks: created, meta } = await submitBrainDump(text, { files });
      setTasks((prev) => [...created, ...prev]);

      const failedLinks = (meta?.links ?? []).filter((link) => link.status === 'failed');
      if (failedLinks.length > 0) {
        setNotice(
          `Created ${created.length} ${created.length === 1 ? 'task' : 'tasks'}, though ${failedLinks.length} link(s) could not be fetched automatically (${failedLinks.map((l) => l.url).join(', ')}).`
        );
      }
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not process your brain dump.');
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleComplete = async (task) => {
    setCompletingId(task.id);
    setError(null);
    try {
      const updated = await completeTask(task.id);
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not complete the task.');
    } finally {
      setCompletingId(null);
    }
  };

  const handleSave = async (task, fields) => {
    setSavingId(task.id);
    setError(null);
    try {
      const updated = await updateTask(task.id, fields);
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your changes.');
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = (task) => setTaskToDelete(task);

  const confirmDelete = async () => {
    const task = taskToDelete;
    setTaskToDelete(null);
    if (!task) return;
    setError(null);
    const prev = tasks;
    setTasks((all) => all.filter((x) => x.id !== task.id));
    try {
      await deleteTask(task.id);
    } catch (err) {
      setTasks(prev);
      setError(err instanceof ApiError ? err.message : 'Could not delete the task.');
    }
  };

  const dateScopedTasks = useMemo(
    () => (selectedDate ? tasks.filter((t) => taskDateKey(t) === selectedDate) : tasks),
    [tasks, selectedDate],
  );

  const activeTasks = useMemo(() => tasks.filter((t) => !isTaskDone(t)), [tasks]);
  const scopedActive = useMemo(() => dateScopedTasks.filter((t) => !isTaskDone(t)), [dateScopedTasks]);
  const scopedDone = useMemo(() => dateScopedTasks.filter(isTaskDone), [dateScopedTasks]);

  const counts = {
    all: scopedActive.length,
    progress: scopedActive.filter((t) => t.done > 0).length,
    new: scopedActive.filter((t) => t.done === 0).length,
    done: scopedDone.length,
  };

  const visible = useMemo(() => {
    const list =
      filter === 'done'
        ? scopedDone
        : scopedActive.filter((t) =>
            filter === 'all' ? true : filter === 'progress' ? t.done > 0 : t.done === 0
          );
    return [...list].sort((a, b) =>
      sort === 'priority' ? PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] : a.dueRank - b.dueRank
    );
  }, [scopedActive, scopedDone, filter, sort]);

  const tabs = [
    ['all', 'All tasks'],
    ['progress', 'In progress'],
    ['new', 'Not started'],
    ['done', 'Completed'],
  ];

  return (
    <>
      <Header />
      <main className="page today">
        <section className="today__hero">
          <h1 className="serif">A little progress, every day.</h1>
          <p>
            {activeTasks.length > 0 && `${activeTasks.length} ${activeTasks.length === 1 ? 'task' : 'tasks'}. `}
            One small step at a time. You’ve got this.
          </p>
        </section>

        <div className="today__layout">
          <aside>
            <CalendarPanel
              tasks={activeTasks}
              plannedCount={activeTasks.length}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
            />
            <AiPanel onSubmit={handleBrainDump} sending={sending} />
          </aside>

          <section>
            <div className="today__title">
              <h2 className="serif">Your tasks</h2>
              <span>{activeTasks.length} active</span>
            </div>

            <div className="filters">
              {tabs.map(([key, label]) => (
                <button
                  key={key}
                  className={`filters__tab${filter === key ? ' is-active' : ''}`}
                  onClick={() => setFilter(key)}
                >
                  {label} <span>{counts[key]}</span>
                </button>
              ))}
              <i className="filters__divider" />
              <button className={`filters__tab${sort === 'priority' ? ' is-active' : ''}`} onClick={() => setSort('priority')}>
                <Flag size={14} /> Priority
              </button>
              <button className={`filters__tab${sort === 'due' ? ' is-active' : ''}`} onClick={() => setSort('due')}>
                <Calendar size={14} /> Due date
              </button>
              <label className="filters__sort">
                Sort: {sort === 'due' ? 'Due date' : 'Priority'}
                <ChevronDown size={16} />
                <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort tasks">
                  <option value="due">Due date</option>
                  <option value="priority">Priority</option>
                </select>
              </label>
            </div>

            {selectedDate && (
              <div className="today__date-filter">
                <span>Showing tasks for <strong>{formatFilterDate(selectedDate)}</strong></span>
                <button type="button" onClick={() => setSelectedDate(null)} aria-label="Clear date filter">
                  <X size={13} /> Show all dates
                </button>
              </div>
            )}

            {notice && <p className="today__notice" role="status">{notice}</p>}
            {error && <p className="today__error" role="alert">{error}</p>}

            {loading ? (
              <div className="today__loading"><Spinner size={22} label="Loading your tasks…" /></div>
            ) : visible.length === 0 ? (
              <p className="today__empty">
                {selectedDate
                  ? 'No tasks scheduled for this date. Click the date again or "Show all dates" to see everything.'
                  : filter === 'done'
                    ? 'No completed tasks yet.'
                    : 'No tasks yet. Try a brain dump to get started.'}
              </p>
            ) : (
              <div className="today__grid">
                {visible.map((t) => (
                  <TaskCard
                    key={t.id}
                    task={t}
                    isCompleting={completingId === t.id}
                    isSaving={savingId === t.id}
                    onOpen={(task) => navigate(`/focus/${task.id}`)}
                    onEdit={() => {}}
                    onSave={handleSave}
                    onDelete={handleDelete}
                    onComplete={handleComplete}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        <ConfirmDialog
          open={!!taskToDelete}
          title="Delete this task?"
          message={taskToDelete ? `“${taskToDelete.title}” and its steps will be permanently removed. This can't be undone.` : ''}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          danger
          onConfirm={confirmDelete}
          onCancel={() => setTaskToDelete(null)}
        />
      </main>
    </>
  );
}
