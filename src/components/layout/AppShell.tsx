import { useLayoutEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { HelpDialog } from '../dialogs/HelpDialog';
import { OfflineAlertBanner } from '../OfflineAlertBanner';
import { DefaultPinBanner } from '../DefaultPinBanner';
import { hubByline, hubName } from '../../api/auth';
import type { Device } from '../../api/types';

export type Tab = 'home' | 'library' | 'schedule' | 'rooms' | 'scenes' | 'announcements' | 'settings';

// `short` is the phone tab-bar label — seven tabs share ~390px, so the longest
// name gets a shorter word instead of being cut off with an ellipsis.
const TABS: { id: Tab; label: string; short?: string; icon: IconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'library', label: 'Library', icon: 'image' },
  { id: 'schedule', label: 'Schedule', icon: 'calendar' },
  { id: 'rooms', label: 'Rooms', icon: 'grid' },
  { id: 'scenes', label: 'Scenes', icon: 'layers' },
  { id: 'announcements', label: 'Announcements', short: 'Announce', icon: 'messageCircle' },
  { id: 'settings', label: 'Settings', icon: 'sliders' },
];

function Brand() {
  return (
    <span className="nav-brand">
      {hubName()}
      {hubByline() && <small className="nav-byline">{hubByline()}</small>}
    </span>
  );
}

interface AppShellProps {
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  deviceCount: number;
  /** Devices currently reporting status === 'online' — shown alongside deviceCount in the top bar on every tab, not just Home, since it's a glance-worthy fleet stat regardless of what else you're doing. */
  onlineCount: number;
  onAddScreen: () => void;
  /** Full device list, just for OfflineAlertBanner — see its own comment. */
  devices: Device[];
  offlineAlertMinutes: number;
  onSetDeviceOfflineAlertsMuted: (deviceId: string, muted: boolean, deviceName: string) => void;
  children: ReactNode;
}

export function AppShell({ tab, onTabChange, deviceCount, onlineCount, onAddScreen, devices, offlineAlertMinutes, onSetDeviceOfflineAlertsMuted, children }: AppShellProps) {
  // Self-contained — a static reference with no app data to show, so it doesn't need
  // to live in App.tsx's own dialog state alongside every data-driven dialog.
  const [showHelp, setShowHelp] = useState(false);
  // Before the new tab's own effects, so one that scrolls to a particular row still can.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [tab]);

  return (
    <div className="app-shell">
      <div className="app-mobile-topbar nav">
        <Brand />
        {/* Mirrors the desktop nav's own "+" below — without this, the global Add
            chooser (screen/location/group/content) was only reachable on desktop;
            on mobile, "Add content" specifically (UploadContentDialog) had no path
            to it at all, since the Library tab's own Add button only covers content,
            not screens/locations/groups, and Home's own "Add a screen" buttons skip
            the chooser and go straight to pairing. */}
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Add a screen" onClick={onAddScreen}>
          <Icon name="plus" size={18} />
        </button>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Help" onClick={() => setShowHelp(true)}>
          <Icon name="helpCircle" size={18} />
        </button>
      </div>

      <div className="app-desktop-nav nav">
        <Brand />
        <span className="tag tag-neutral">{deviceCount} screen{deviceCount === 1 ? '' : 's'}</span>
        {deviceCount > 0 && (
          <>
            <span className="status-pill is-online">{onlineCount} online</span>
            {/* Warning styling (not plain neutral) once any screen is actually offline —
                matches how device rows elsewhere flag an offline/failed state, rather
                than reading as just another neutral count next to the two above it. */}
            <span className={`tag ${deviceCount - onlineCount > 0 ? 'tag-warning' : 'tag-neutral'}`}>{deviceCount - onlineCount} offline</span>
          </>
        )}
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Help" onClick={() => setShowHelp(true)}>
          <Icon name="helpCircle" size={16} />
        </button>
        <button type="button" className="btn btn-primary btn-icon" aria-label="Add a screen" onClick={onAddScreen}>
          <Icon name="plus" size={16} />
        </button>
      </div>

      <div className="app-desktop-layout" style={{ flex: 1 }}>
        <nav className="app-sidebar">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`app-sidebar-btn${tab === t.id ? ' is-active' : ''}`}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => onTabChange(t.id)}
            >
              <Icon name={t.icon} size={16} />
              {t.label}
            </button>
          ))}
        </nav>
        <main className="app-content">
          <DefaultPinBanner />
          <OfflineAlertBanner devices={devices} thresholdMinutes={offlineAlertMinutes} onSetMuted={onSetDeviceOfflineAlertsMuted} />
          {children}
        </main>
      </div>

      <nav className="app-tabbar">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`app-tabbar-btn${tab === t.id ? ' is-active' : ''}`}
            aria-label={t.label}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => onTabChange(t.id)}
          >
            <Icon name={t.icon} size={18} />
            {/* A bare text node here can't be truncated — the longest label
                ("Announcements") was overflowing its own flex cell at narrow phone
                widths and visually running into "Schedule" next to it, with no gap,
                instead of wrapping or clipping. Wrapping it so .app-tabbar-btn span's
                ellipsis rule (app.css) has something to apply to. */}
            <span>{t.short ?? t.label}</span>
          </button>
        ))}
      </nav>

      {showHelp && <HelpDialog onClose={() => setShowHelp(false)} />}
    </div>
  );
}
