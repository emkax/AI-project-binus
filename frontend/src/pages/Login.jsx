import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Leaf, Eye, EyeOff } from 'lucide-react';
import Plant from '../components/Plant';
import Spinner from '../components/Spinner';
import { useAuth } from '../context/auth';
import { ApiError } from '../services/api';
import './Login.css';

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const from = location.state?.from?.pathname ?? '/today';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    setError(null);
    try {
      await login({ email: email.trim(), password });
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not log in. Please try again.');
    } finally {
      setSubmitting(false);
    }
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
          <h1 className="serif">Welcome back!</h1>
          <p className="login__lead">Log in to continue your gardening journey, one small step at a time.</p>

          <form className="login__form" onSubmit={handleSubmit}>
            {error && <p className="login__error" role="alert">{error}</p>}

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

            <label className="login__field">
              <span>Password</span>
              <div className="login__password">
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="login__eye"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPw((v) => !v)}
                >
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <div className="login__row">
              <label className="login__remember">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                Remember me
              </label>
              <button type="button" className="login__link" onClick={() => navigate('/forgot-password')}>
                Forgot password?
              </button>
            </div>

            <button type="submit" className="btn btn--primary login__submit" disabled={submitting}>
              {submitting ? <Spinner size={16} /> : 'Log in'}
            </button>

            <p className="login__signup">
              Don’t have an account?{' '}
              <button type="button" className="login__link" onClick={() => navigate('/signup')}>Sign up</button>
            </p>
          </form>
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
          <h2 className="serif">Your garden is waiting.</h2>
          <p>A little progress, every day.</p>
        </div>
      </section>
    </main>
  );
}
