import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Leaf, Check, Split } from 'lucide-react';
import Plant from '../components/Plant';
import { useAuth } from '../context/auth';
import './Landing.css';

// Illustrative-only splitter samples (no backend).
const SAMPLES = {
  'Write thesis chapter 1': [
    ['Open a doc and title it “Chapter 1”', '5 min', true],
    ['Jot 3 main points to cover', '10 min', false],
    ['Find one reference to cite', '10 min', false],
    ['Write a rough opening paragraph', '15 min', false],
  ],
  'Tidy my workspace': [
    ['Clear one corner of the desk', '5 min', true],
    ['Sort papers into two piles', '5 min', false],
    ['Put away what you don’t need', '10 min', false],
    ['Wipe the surface', '5 min', false],
  ],
  'Prepare the client deck': [
    ['Open a fresh slide file', '5 min', true],
    ['Write titles for the first 5 slides', '10 min', false],
    ['Fill the problem & solution slides', '15 min', false],
    ['Add one supporting visual', '10 min', false],
  ],
};
const SAMPLE_KEYS = Object.keys(SAMPLES);

export default function Landing() {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();

  const [active, setActive] = useState(SAMPLE_KEYS[0]);
  const [done, setDone] = useState({ 0: true }); 

  // Logged-in users skip the landing and go straight to the app.
  if (isAuthenticated) return <Navigate to="/today" replace />;

  const steps = SAMPLES[active];
  const completed = Object.values(done).filter(Boolean).length;
  const pct = Math.round((completed / steps.length) * 100);

  const pickSample = (key) => { setActive(key); setDone({ 0: true }); };
  const toggle = (i) => setDone((d) => ({ ...d, [i]: !d[i] }));

  return (
    <div className="landing">
      {/* Nav */}
      <header className="landing__nav">
        <div className="landing__brand">
          <span className="landing__logo"><img src="/image.png" alt="SeKarin logo" /></span>
          <span className="landing__name serif">SeKarin</span>
          <span className="landing__tagline">Sekarang Kelarin</span>
        </div>
        <div className="landing__nav-actions">
          <button className="landing__login" onClick={() => navigate('/login')}>Log in</button>
          <button className="btn btn--primary" onClick={() => navigate('/signup')}>Get started</button>
        </div>
      </header>

      {/* Hero */}
      <section className="landing__hero">
        <div className="landing__hero-copy">
          <h1 className="serif">
            A big task feels heavy? <em>Break it into small steps</em> that feel light.
          </h1>
          <p>
            You're not lazy, your brain is just overwhelmed by the mountain. <b>SeKarin</b> turns a
            messy brain dump into prioritized tasks and 5–15 minute micro-steps, and grows a garden
            as you go.
          </p>

          {/* Illustrative splitter */}
          <div className="landing__demo">
            <div className="landing__demo-head">
              <span>Pick an example to see it broken down:</span>
              <span className="landing__demo-count">{completed} / {steps.length} done</span>
            </div>
            <div className="landing__chips">
              {SAMPLE_KEYS.map((k) => (
                <button key={k} className={`landing__chip${active === k ? ' is-on' : ''}`} onClick={() => pickSample(k)}>
                  <Split size={13} /> {k}
                </button>
              ))}
            </div>
            <ul className="landing__steps">
              {steps.map(([text, mins], i) => (
                <li key={i} className={`landing__step${done[i] ? ' is-done' : ''}`} onClick={() => toggle(i)}>
                  <span className="landing__check">{done[i] && <Check size={13} />}</span>
                  <span className="landing__step-text">{text}</span>
                  <span className="landing__step-min">{mins}</span>
                </li>
              ))}
            </ul>
            <div className="progress landing__progress"><span style={{ width: `${pct}%` }} /></div>
          </div>

          <div className="landing__hero-cta">
            <button className="btn btn--primary" onClick={() => navigate('/signup')}>Start your first step</button>
            <button className="btn" onClick={() => navigate('/login')}>Log in</button>
          </div>
        </div>

        {/* Hero art */}
        <aside className="landing__hero-art">
          <span className="landing__petal landing__petal--1"><Leaf size={20} /></span>
          <span className="landing__petal landing__petal--2"><Leaf size={16} /></span>
          <span className="landing__petal landing__petal--3"><Leaf size={18} /></span>
          <div className="landing__hero-plant"><Plant variant="row-1-column-5" size={240} /></div>
          <div className="landing__hero-caption">
            <h2 className="serif">Your garden is waiting.</h2>
            <p>A little progress, every day.</p>
          </div>
        </aside>
      </section>
    </div>
  );
}
