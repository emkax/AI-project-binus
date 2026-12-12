import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Leaf, ChevronLeft } from 'lucide-react';
import Plant from '../components/Plant';
import Spinner from '../components/Spinner';
import './Login.css'; // shared styles so the auth pages match exactly

const STEPS = [
  'Enter your email address below.',
  'We’ll send you a link to reset your password.',
  'Open the link, choose a new password, and log back in.',
];

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  // NOTE: no backend reset endpoint exists yet. This shows a privacy-safe
  // confirmation without actually sending anything. Wire to a real endpoint later.
  const handleSubmit = (e) => {
    e.preventDefault();
    if (!email.trim() || submitting) return;
    setSubmitting(true);
    setTimeout(() => {
      setSubmitting(false);
      setSent(true);
    }, 500);
  };

  return (
    <main className="login">
      {/* Left: form */}
      <section className="login__form-side">
        <div className="login__brand">
          <span className="login__logo"><img src="/image.png" alt="SeKarin logo" /></span>
          <span className="login__name">SeKarin</span>
          <span className="login__tagline">Sekarang Kelarin</span>
        </div>

        <div className="login__form-wrap">
          <button type="button" className="forgot__back" onClick={() => navigate('/login')}>
            <ChevronLeft size={16} /> Back to log in
          </button>

          <h1 className="serif">Forgot your password?</h1>
          <p className="login__lead">
            No worries, it happens. Enter the email you signed up with and we’ll help you get back to your garden.
          </p>

          <ol className="forgot__steps">
            {STEPS.map((text, i) => (
              <li key={i} className="forgot__step">
                <span className="forgot__step-num">{i + 1}</span>
                <span>{text}</span>
              </li>
            ))}
          </ol>

          {sent ? (
            <p className="forgot__sent" role="status">
              If an account exists for <b>{email}</b>, a reset link is on its way. Check your inbox.
            </p>
          ) : (
            <form className="login__form" onSubmit={handleSubmit}>
              <label className="login__field">
                <span>Email address</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                />
              </label>

              <button type="submit" className="btn btn--primary login__submit" disabled={submitting}>
                {submitting ? <Spinner size={16} /> : 'Send reset link'}
              </button>

              <p className="forgot__hint">Can’t find it? Check your spam folder, or try again in a few minutes.</p>
            </form>
          )}

          <p className="login__signup">
            Remembered it?{' '}
            <button type="button" className="login__link" onClick={() => navigate('/login')}>Log in</button>
          </p>
        </div>
      </section>

      {/* Right: illustration */}
      <section className="login__art-side" aria-hidden="true">
        <span className="login__leaf login__leaf--1"><Leaf size={22} /></span>
        <span className="login__leaf login__leaf--2"><Leaf size={16} /></span>
        <span className="login__leaf login__leaf--3"><Leaf size={20} /></span>
        <span className="login__leaf login__leaf--4"><Leaf size={14} /></span>

        <div className="login__plants">
          <div className="login__plant login__plant--left"><Plant variant="row-2-column-1" size={150} /></div>
          <div className="login__plant login__plant--center"><Plant variant="row-1-column-5" size={210} /></div>
          <div className="login__plant login__plant--right"><Plant variant="row-3-column-6" size={150} /></div>
        </div>

        <div className="login__art-caption">
          <h2 className="serif">We’ll help you back in.</h2>
          <p>Your garden will be right where you left it.</p>
        </div>
      </section>
    </main>
  );
}
