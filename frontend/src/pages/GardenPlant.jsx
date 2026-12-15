import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, Check, Sprout } from 'lucide-react';
import Header from '../components/Header';
import Plant from '../components/Plant';
import Spinner from '../components/Spinner';
import { plantByKey, resolvePlant, COLLECT_GOAL } from '../data/plants';
import { listTasks } from '../services/tasks';
import { ApiError } from '../services/api';
import './GardenPlant.css';

const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';

const collectionClass = (c) => `gp--${c.toLowerCase().replace(/\s+/g, '-')}`;

export default function GardenPlant() {
  const { plantKey } = useParams();
  const navigate = useNavigate();
  const plant = plantByKey(plantKey);

  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await listTasks({ status: 'COMPLETED', limit: '100' });
        if (active) setTasks(data);
      } catch (err) {
        if (active) setError(err instanceof ApiError ? err.message : 'Could not load this plant.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [plantKey]);

  // Tasks that grew THIS plant, newest first.
  const journey = useMemo(() => {
    if (!plant) return [];
    return tasks
      .filter((t) => resolvePlant(t.plant ?? t.id).key === plant.key)
      .sort((a, b) => new Date(b.completedAt ?? 0) - new Date(a.completedAt ?? 0));
  }, [tasks, plant]);

  if (!plant) {
    return (
      <>
        <Header />
        <main className="page gp">
          <div className="gp__notfound">
            <p>That plant doesn’t exist.</p>
            <button className="btn btn--primary" onClick={() => navigate('/garden')}>Back to My garden</button>
          </div>
        </main>
      </>
    );
  }

  const count = journey.length;
  const owned = count > 0;
  const pct = Math.min(100, (count / COLLECT_GOAL) * 100);
  const firstOn = owned
    ? fmtDate([...journey].sort((a, b) => new Date(a.completedAt ?? 0) - new Date(b.completedAt ?? 0))[0].completedAt)
    : null;

  return (
    <>
      <Header />
      <main className={`page gp ${collectionClass(plant.collection)}`}>
       <div className="gp__inner">
        <button className="gp__back" onClick={() => navigate('/garden')}>
          <ChevronLeft size={16} /> Back to My garden
        </button>

        <div className="gp__layout">
          {/* Left: plant card */}
          <aside className="gp__card">
            <div className={`gp__art${owned ? '' : ' is-locked'}`}>
              <span className={owned ? '' : 'gp__silhouette'}>
                <Plant variant={plant.key} size={200} />
              </span>
            </div>
            <h2 className="gp__name serif">{owned ? plant.name : '? ? ?'}</h2>
            <p className="gp__meta">
              {owned ? `Collected ${count} ${count === 1 ? 'time' : 'times'} · first on ${firstOn}` : 'Not discovered yet'}
            </p>
            <div className="gp__barrow">
              <div className="progress gp__bar"><span style={{ width: `${pct}%` }} /></div>
              <span className="gp__count">x{count}</span>
            </div>
            <p className="gp__hint">
              {owned
                ? count >= COLLECT_GOAL
                  ? `${COLLECT_GOAL} of ${COLLECT_GOAL} · Fully grown`
                  : `${count} of ${COLLECT_GOAL}`
                : 'Complete a task to discover this plant'}
            </p>
          </aside>

          {/* Right: journey */}
          <section className="gp__journey">
            <div className="gp__journey-head">
              <h1 className="serif">Your journey</h1>
              <span>{count} tasks completed</span>
            </div>

            {error && <p className="gp__error" role="alert">{error}</p>}

            {loading ? (
              <div className="gp__loading"><Spinner size={22} label="Loading…" /></div>
            ) : owned ? (
              <ol className="gp__timeline">
                {journey.map((t) => (
                  <li key={t.id} className="gp__row">
                    <span className="gp__node"><Check size={16} /></span>
                    <div className="gp__rowcard">
                      <div className="gp__rowtop">
                        <h3>{t.title}</h3>
                        <span className="gp__date">{fmtDate(t.completedAt)}</span>
                      </div>
                      <div className="gp__chips">
                        <span className="chip">{t.category}</span>
                        <span className="chip">{t.minutes} min</span>
                        <span className="chip">{t.done} of {t.totalSteps} steps</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="gp__empty">
                <span className="gp__empty-icon"><Sprout size={26} /></span>
                <h3 className="serif">Your journey starts here</h3>
                <p>
                  Finish a small step and this plant will join your garden.<br />
                  Every task you complete adds to its story.
                </p>
                <button className="btn btn--primary" onClick={() => navigate('/today')}>Go to today’s tasks</button>
              </div>
            )}
          </section>
        </div>
       </div>
      </main>
    </>
  );
}
