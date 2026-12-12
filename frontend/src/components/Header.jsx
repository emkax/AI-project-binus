import { NavLink } from 'react-router-dom';
import { Lock } from 'lucide-react';
import SettingsMenu from './SettingsMenu';
import AccountMenu from './AccountMenu';
import HelpMenu from './HelpMenu';
import './Header.css';

const links = [
  { to: '/', label: 'Today', end: true },
  { to: '/garden', label: 'My garden' },
];

export default function Header({ locked = false }) {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <header className="header">
      <div className="header__brand">
        <span className="header__logo"><img src="/image.png" alt="sekarin logo" /></span>
        <span className="header__name">sekarin</span>
        <span className="header__tagline">Room for one small step</span>
      </div>

      <nav className={`header__nav${locked ? ' is-locked' : ''}`}>
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.end}
            tabIndex={locked ? -1 : 0}
            onClick={(e) => locked && e.preventDefault()}
            className={({ isActive }) => `header__link${isActive ? ' is-active' : ''}`}
          >
            {l.label}
          </NavLink>
        ))}
      </nav>

      <div className="header__right">
        {locked ? (
          <div className="header__lock"><Lock size={14} /> Pause to navigate</div>
        ) : (
          <span className="header__date">{today}</span>
        )}
        <HelpMenu />
        <SettingsMenu />
        <AccountMenu />
      </div>
    </header>
  );
}