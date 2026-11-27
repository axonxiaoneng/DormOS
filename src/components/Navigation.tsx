import { memo, type ReactNode } from 'react';
import { useDormOSActions, useDormOSCore } from '../core/store';
import type { PageId } from '../types/dormos';
import {
  AutomationIcon,
  CarIcon,
  ControlIcon,
  EnvIcon,
  HomeIcon,
} from './Icons';

interface NavEntry {
  id: PageId;
  label: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavEntry[] = [
  { id: 'home', label: '全屋', icon: <HomeIcon /> },
  { id: 'control', label: '控制中心', icon: <ControlIcon /> },
  { id: 'car', label: '车辆', icon: <CarIcon /> },
  { id: 'automation', label: '自动化', icon: <AutomationIcon /> },
  { id: 'environment', label: '环境', icon: <EnvIcon /> },
];

export const Navigation = memo(function Navigation() {
  const { activePage } = useDormOSCore();
  const { setActivePage } = useDormOSActions();

  return (
    <nav className="glass-panel nav-bar" aria-label="主导航">
      <div className="nav-desktop-header">
        <div className="aero-orb" aria-hidden="true">
          <HomeIcon width={18} height={18} />
        </div>
        <div>
          <div className="nav-desktop-title">DormOS</div>
          <div className="nav-desktop-sub">人车家全生态</div>
        </div>
      </div>
      {NAV_ITEMS.map((item) => {
        const isActive = activePage === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`nav-item${isActive ? ' active' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => setActivePage(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
});
