import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Leaf, Eye, EyeOff } from 'lucide-react';
import Plant from '../components/Plant';
import Spinner from '../components/Spinner';
import { useAuth } from '../context/auth';
import { ApiError } from '../services/api';
import './Login.css';

export default function Signup() {
  const navigate = useNavigate();
  const { signup } = useAuth();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [agree, setAgree] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (name.trim().length < 2) return setError('Please enter your name (at least 2 characters).');
    if (!email.trim()) return setError('Please enter your email address.');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    if (!agree) return setError('Please agree to the Terms of Service and Privacy Policy.');

    setSubmitting(true);
    setError(null);
    try {
      await signup({ name: name.trim(), email: email.trim(), password });
      navigate('/today', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create your account. Please try again.');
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
          <h1 className="serif">Create your account</h1>
          <p className="login__lead">Sign up to turn big thoughts into small, doable steps and start growing your garden.</p>

          <form className="login__form" onSubmit={handleSubmit}>
            {error && <p className="login__error" role="alert">{error}</p>}

            <label className="login__field">
              <span>Full name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                autoComplete="name"
                required
              />
            </label>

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
                  placeholder="Create a password"
                  autoComplete="new-password"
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
              <small className="signup__hint">At least 8 characters</small>
            </label>

            <label className="login__field">
              <span>Confirm password</span>
              <div className="login__password">
                <input
                  type={showConfirm ? 'text' : 'password'}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Re-enter your password"
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="login__eye"
                  aria-label={showConfirm ? 'Hide password' : 'Show password'}
                  onClick={() => setShowConfirm((v) => !v)}
                >
                  {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <label className="signup__agree">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>
                I agree to the{' '}
                <button type="button" className="login__link" onClick={(e) => e.preventDefault()}>Terms of Service</button>
                {' '}and{' '}
                <button type="button" className="login__link" onClick={(e) => e.preventDefault()}>Privacy Policy</button>
              </span>
            </label>

            <button type="submit" className="btn btn--primary login__submit" disabled={submitting}>
              {submitting ? <Spinner size={16} /> : 'Create account'}
            </button>

            <p className="login__signup">
              Already have an account?{' '}
              <button type="button" className="login__link" onClick={() => navigate('/login')}>Log in</button>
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
          <h2 className="serif">Every garden starts small.</h2>
          <p>Your first plant is waiting for you.</p>
        </div>
      </section>
    </main>
  );
}
