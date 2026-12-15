import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import Panel from './Panel';
import { taskDateKey } from '../services/tasks';
import './CalendarPanel.css';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const pad2 = (n) => String(n).padStart(2, '0');
const makeDateKey = (y, m, d) => `${y}-${pad2(m + 1)}-${pad2(d)}`;

function formatSelectedLabel(dateKey, todayKey) {
  if (!dateKey || dateKey === todayKey) return 'Today';
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function CalendarPanel({ tasks = [], plannedCount, selectedDate = null, onSelectDate }) {
  const now = new Date();
  const todayKey = makeDateKey(now.getFullYear(), now.getMonth(), now.getDate());
  const [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() });

  const countsByDate = useMemo(() => {
    const map = new Map();
    for (const task of tasks) {
      const key = taskDateKey(task);
      if (!key) continue;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  const offset = (new Date(view.y, view.m, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const cells = [...Array(offset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  const shift = (n) =>
    setView(({ y, m }) => {
      const d = new Date(y, m + n, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const handleDayClick = (dateKey) => {
    onSelectDate?.(selectedDate === dateKey ? null : dateKey);
  };

  const jumpToToday = () => {
    setView({ y: now.getFullYear(), m: now.getMonth() });
    onSelectDate?.(selectedDate === todayKey ? null : todayKey);
  };

  const label = new Date(view.y, view.m, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const visibleCount = selectedDate
    ? (countsByDate.get(selectedDate) ?? 0)
    : (plannedCount ?? tasks.length);

  return (
    <Panel icon={Calendar} title="Calendar">
      <div className="cal__nav">
        <strong>{label}</strong>
        <div>
          <button type="button" onClick={() => shift(-1)} aria-label="Previous month">
            <ChevronLeft size={16} />
          </button>
          <button type="button" onClick={() => shift(1)} aria-label="Next month">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="cal__grid">
        {WEEKDAYS.map((d, i) => (
          <span key={i} className="cal__dow">{d}</span>
        ))}
        {cells.map((d, i) => {
          if (!d) {
            return <span key={`empty-${i}`} className="cal__empty" aria-hidden="true" />;
          }
          const dateKey = makeDateKey(view.y, view.m, d);
          const isToday = dateKey === todayKey;
          const isSelected = selectedDate === dateKey;
          const count = countsByDate.get(dateKey) ?? 0;

          const classes = [
            'cal__day',
            isToday ? 'is-today' : '',
            isSelected ? 'is-selected' : '',
            selectedDate && isToday && !isSelected ? 'is-today-ring' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <button
              key={dateKey}
              type="button"
              className={classes}
              aria-pressed={isSelected}
              aria-label={`${dateKey}${count > 0 ? `, ${count} tasks` : ''}`}
              onClick={() => handleDayClick(dateKey)}
            >
              {d}
              {count > 0 && <i className="cal__dot" />}
            </button>
          );
        })}
      </div>

      <div className="cal__foot">
        <div className="cal__foot-left">
          <button type="button" className="cal__today-btn" onClick={jumpToToday}>
            {formatSelectedLabel(selectedDate, todayKey)}
          </button>
          {selectedDate && (
            <button type="button" className="cal__clear-btn" onClick={() => onSelectDate?.(null)}>
              All
            </button>
          )}
        </div>
        <span className="cal__foot-count">
          {visibleCount} {visibleCount === 1 ? 'task' : 'tasks'} planned
        </span>
      </div>
    </Panel>
  );
}
