import { BookOpen, CalendarDays, ClipboardList, Dumbbell, Settings, TrendingUp } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import styles from './AppShell.module.css';
import { UpdatePrompt } from './UpdatePrompt';

// Only pages that really exist are listed.
const NAV = [
  { to: '/', label: '训练', icon: Dumbbell, end: true },
  { to: '/plan', label: '计划', icon: ClipboardList, end: false },
  { to: '/exercises', label: '动作', icon: BookOpen, end: false },
  { to: '/history', label: '历史', icon: CalendarDays, end: false },
  { to: '/progress', label: '进步', icon: TrendingUp, end: false },
];

const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? `${styles.navItem} ${styles.active}` : styles.navItem);

export function AppShell() {
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar} aria-label="主导航">
        <div className={styles.brand}><Dumbbell size={23} aria-hidden="true" />RepLog</div>
        <nav className={styles.sideNav}>
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={navClass}>
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <NavLink to="/settings" className={navClass}>
          <Settings size={20} aria-hidden="true" />
          <span>设置</span>
        </NavLink>
      </aside>

      <header className={styles.topbar}>
        <span className={styles.brand}><Dumbbell size={23} aria-hidden="true" />RepLog</span>
        <NavLink to="/settings" className={styles.iconLink} aria-label="设置">
          <Settings size={22} aria-hidden="true" />
        </NavLink>
      </header>

      <main className={styles.main}>
        <div className={styles.content}>
          <UpdatePrompt />
          <Outlet />
        </div>
      </main>

      <nav className={styles.bottomNav} aria-label="主导航">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? `${styles.tab} ${styles.tabActive}` : styles.tab)}>
            <Icon size={22} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
