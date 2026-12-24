import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  Building2,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  Cpu,
  Database,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Plug,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Target,
  Users,
  X,
} from 'lucide-react';
import { CURRENT_ANALYST } from '../../data/demoAssets';
import { LegalLinks } from '../common/LegalLinks';
import { RouteBoundary } from '../common/RouteBoundary';
import { DataGate } from '../../backend/DataGate';
import { actions, isLive, useActionRunner } from '../../services/actions';
import {
  analyticsService,
  personProfileService,
  researchJobService,
  workspaceService,
} from '../../services';
import { useRepositoryVersion } from '../../hooks/useDemoStore';
import { formatRelativeTime } from '../../utils/formatters';
import { Avatar } from '../common/Avatar';
import { useToast } from '../common/ToastProvider';
import { useAuth } from '../../auth/AuthProvider';
import { usePermissions } from '../../auth/usePermissions';
import { ROLE_LABELS } from '../../auth/permissions';

interface NavGroup {
  label: string;
  items: {
    to: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeCount?: number;
  }[];
}

const ROUTE_TITLES: Record<string, { title: string; parent?: string }> = {
  '/dashboard': { title: 'Dashboard', parent: 'Overview' },
  '/comments': { title: 'Comment Intelligence', parent: 'Intelligence' },
  '/profiles': { title: 'Profile Intelligence', parent: 'Intelligence' },
  '/companies': { title: 'Company Intelligence', parent: 'Intelligence' },
  '/research': { title: 'Research Queue', parent: 'Intelligence' },
  '/leads': { title: 'Qualified Leads', parent: 'Lead Management' },
  '/verification': { title: 'Verification Queue', parent: 'Lead Management' },
  '/analytics': { title: 'Performance Analytics', parent: 'Analytics' },
  '/sources': { title: 'Content Sources', parent: 'System' },
  '/integrations': { title: 'Integrations', parent: 'System' },
  '/settings': { title: 'Settings', parent: 'System' },
};

export const AppShell: React.FC = () => {
  const version = useRepositoryVersion();
  const location = useLocation();
  const navigate = useNavigate();
  const { notify } = useToast();
  const auth = useAuth();
  const { can, guard } = usePermissions();
  const { run } = useActionRunner();
  const authOn = auth.status !== 'disabled';
  // Demo mode keeps the demo analyst; auth mode shows the signed-in user.
  const identity = authOn
    ? {
        name: auth.displayName,
        avatar: undefined as string | undefined,
        role: auth.role ? ROLE_LABELS[auth.role] : '',
        email: auth.email,
        subtitle: auth.role ? ROLE_LABELS[auth.role] : '',
      }
    : { ...CURRENT_ANALYST, subtitle: 'Intelligence Desk' };

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMobileOpen(false);
    setSearchFocused(false);
    setNotifOpen(false);
    setWorkspaceOpen(false);
    setProfileMenuOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) {
        setSearchFocused(false);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (workspaceRef.current && !workspaceRef.current.contains(target)) {
        setWorkspaceOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const notifications = useMemo(() => {
    void version;
    return workspaceService.getNotifications();
  }, [version]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const settings = useMemo(() => {
    void version;
    return workspaceService.getSettings();
  }, [version]);

  const awaitingVerificationCount = useMemo(() => {
    void version;
    return personProfileService.getMetrics().awaitingVerification;
  }, [version]);

  const pendingOrFailedResearchCount = useMemo(() => {
    void version;
    return researchJobService
      .listAll()
      .filter(
        (j) =>
          j.status === 'Research pending' ||
          j.status === 'Research failed' ||
          j.status === 'Manual review required',
      ).length;
  }, [version]);

  const searchResults = useMemo(() => {
    void version;
    return analyticsService.globalSearch(searchQuery);
  }, [searchQuery, version]);

  const hasSearchResults =
    searchResults.profiles.length > 0 ||
    searchResults.identities.length > 0 ||
    searchResults.companies.length > 0 ||
    searchResults.comments.length > 0 ||
    searchResults.leads.length > 0;

  const navGroups: NavGroup[] = [
    {
      label: 'Overview',
      items: [{ to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard }],
    },
    {
      label: 'Intelligence',
      items: [
        { to: '/comments', label: 'Comment Intelligence', icon: MessageSquareText },
        { to: '/profiles', label: 'Profile Intelligence', icon: Users },
        { to: '/companies', label: 'Company Intelligence', icon: Building2 },
        {
          to: '/research',
          label: 'Research Queue',
          icon: Cpu,
          badgeCount: pendingOrFailedResearchCount,
        },
      ],
    },
    {
      label: 'Lead Management',
      items: [
        { to: '/leads', label: 'Qualified Leads', icon: Target },
        {
          to: '/verification',
          label: 'Verification Queue',
          icon: ShieldCheck,
          badgeCount: awaitingVerificationCount,
        },
      ],
    },
    {
      label: 'Analytics',
      items: [{ to: '/analytics', label: 'Performance Analytics', icon: BarChart3 }],
    },
    {
      label: 'System',
      items: [
        { to: '/sources', label: 'Content Sources', icon: Database },
        { to: '/integrations', label: 'Integrations', icon: Plug },
        { to: '/settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const pageMeta = useMemo(() => {
    if (location.pathname.startsWith('/profiles/')) {
      return { title: 'Profile Detail', parent: 'Profile Intelligence' };
    }
    if (location.pathname.startsWith('/companies/')) {
      return { title: 'Company Detail', parent: 'Company Intelligence' };
    }
    return ROUTE_TITLES[location.pathname] ?? { title: 'Dashboard', parent: 'Overview' };
  }, [location.pathname]);

  const handleResetDemo = () => {
    if (!guard('resetDemo')) return;
    actions.resetDemoData();
    setWorkspaceOpen(false);
    notify(
      'Demonstration dataset restored',
      'All 40 profiles, 15 companies, 100 comments, 20 leads, and verification states reset to baseline.',
      'info',
    );
  };

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 select-none">
      {/* Brand Lockup */}
      <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 shrink-0">
        <Link
          to="/dashboard"
          className="flex items-center gap-2.5 min-w-0 focus:outline-none"
        >
          <div className="h-8 w-8 rounded-md bg-slate-900 text-white flex items-center justify-center font-bold text-sm tracking-tight shrink-0">
            CI
          </div>
          {(!collapsed || isMobile) && (
            <div className="min-w-0 leading-tight">
              <div className="text-sm font-bold tracking-tight text-slate-900 truncate">
                CHANNELIAM
              </div>
              <div className="text-[11px] font-medium text-slate-500 truncate">
                Audience Intelligence
              </div>
            </div>
          )}
        </Link>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        )}
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {navGroups.map((group) => (
          <div key={group.label}>
            {(!collapsed || isMobile) && (
              <div className="px-2.5 mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    title={collapsed && !isMobile ? item.label : undefined}
                    className={({ isActive }) =>
                      `group flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-blue-50 text-blue-700'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                      }`
                    }
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="h-4 w-4 shrink-0" />
                      {(!collapsed || isMobile) && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </span>
                    {(!collapsed || isMobile) &&
                      typeof item.badgeCount === 'number' &&
                      item.badgeCount > 0 && (
                        <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                          {item.badgeCount}
                        </span>
                      )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Demo Environment Note */}
      {(!collapsed || isMobile) && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70">
          <div className="text-[11px] font-semibold text-slate-700">
            {isLive ? 'Live Workspace' : 'Demonstration Environment'}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
            {isLive ? 'Supabase data · Changes are saved for your team' : 'India & MENA demo data · Backend integration pending'}
          </p>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 ${
          collapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-[264px] max-w-[82vw] h-full z-10">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4">
          {/* Left: Mobile Menu + Contextual Breadcrumb & Page Title */}
          <div className="flex items-center gap-3 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-md text-slate-600 hover:bg-slate-100"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              {pageMeta.parent && (
                <>
                  <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                    {pageMeta.parent}
                  </span>
                  <span className="text-slate-300 hidden sm:inline">/</span>
                </>
              )}
              <h1 className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {pageMeta.title}
              </h1>
            </div>
          </div>

          {/* Center: Global Search */}
          <div ref={searchRef} className="relative flex-1 max-w-md hidden md:block">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchFocused(true);
              }}
              placeholder="Search profiles, handles, companies, comments, leads..."
              className="w-full h-9 pl-9 pr-8 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {searchFocused && searchQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden z-50 max-h-[420px] overflow-y-auto">
                {!hasSearchResults ? (
                  <div className="p-4 text-xs text-slate-500 text-center">
                    No matching profiles, identities, companies, comments, or leads for &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {searchResults.profiles.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                          Consolidated Profiles
                        </div>
                        {searchResults.profiles.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              navigate(item.route);
                              setSearchFocused(false);
                              setSearchQuery('');
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                          >
                            <div className="text-xs font-medium text-slate-900">{item.title}</div>
                            <div className="text-[11px] text-slate-500">{item.subtitle}</div>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.identities.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                          Social Identities
                        </div>
                        {searchResults.identities.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              navigate(item.route);
                              setSearchFocused(false);
                              setSearchQuery('');
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                          >
                            <div className="text-xs font-medium text-slate-900">{item.title}</div>
                            <div className="text-[11px] text-slate-500">{item.subtitle}</div>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.companies.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                          Companies
                        </div>
                        {searchResults.companies.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              navigate(item.route);
                              setSearchFocused(false);
                              setSearchQuery('');
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                          >
                            <div className="text-xs font-medium text-slate-900">{item.title}</div>
                            <div className="text-[11px] text-slate-500">{item.subtitle}</div>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.comments.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                          Comments
                        </div>
                        {searchResults.comments.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              navigate(item.route);
                              setSearchFocused(false);
                              setSearchQuery('');
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                          >
                            <div className="text-xs font-medium text-slate-900">{item.title}</div>
                            <div className="text-[11px] text-slate-500">{item.subtitle}</div>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.leads.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                          Qualified Leads
                        </div>
                        {searchResults.leads.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              navigate(item.route);
                              setSearchFocused(false);
                              setSearchQuery('');
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                          >
                            <div className="text-xs font-medium text-slate-900">{item.title}</div>
                            <div className="text-[11px] text-slate-500">{item.subtitle}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Workspace Selector + Notifications + User Profile */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Workspace Selector */}
            <div ref={workspaceRef} className="relative">
              <button
                type="button"
                onClick={() => setWorkspaceOpen((o) => !o)}
                className="h-9 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <span className="max-w-[175px] truncate">
                  {authOn ? auth.activeWorkspace?.name ?? settings.workspaceName : settings.workspaceName}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              </button>
              {workspaceOpen && (
                <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-lg shadow-lg p-3 z-50">
                  <div className="text-xs font-semibold text-slate-900">
                    Active Workspace
                  </div>
                  {authOn && auth.memberships.length > 0 && (
                    <div className="mt-2 space-y-0.5" role="listbox" aria-label="Your workspaces">
                      {auth.memberships.map((m) => {
                        const active = m.workspace_id === auth.activeWorkspace?.workspace_id;
                        return (
                          <button
                            key={m.workspace_id}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => {
                              auth.selectWorkspace(m.workspace_id);
                              setWorkspaceOpen(false);
                              if (!active) notify('Workspace switched', `${m.name} · ${ROLE_LABELS[m.role]}`, 'info');
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left text-xs transition-colors ${
                              active ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate">{m.name}</span>
                            <span className="flex items-center gap-1.5 shrink-0 text-[11px] text-slate-500">
                              {ROLE_LABELS[m.role]}
                              {active && <Check className="h-3.5 w-3.5 text-blue-600" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    {isLive
                      ? `${settings.regionFocus || 'Live workspace'}. Data is loaded from the workspace database; changes are saved for your whole team.`
                      : `${settings.regionFocus}. Edits persist locally in your browser; live Supabase backend connects in Phase 2.`}
                  </p>
                  <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setWorkspaceOpen(false);
                        navigate('/settings');
                      }}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900"
                    >
                      Workspace Settings
                    </button>
                    {!isLive && (
                    <button
                      type="button"
                      onClick={handleResetDemo}
                      disabled={!can('resetDemo')}
                      title={can('resetDemo') ? undefined : 'Owners and admins only'}
                      className="disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset Demo Data
                    </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Notifications */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative h-9 w-9 rounded-md border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 transition-colors"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-mono font-semibold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-1.5 w-88 sm:w-96 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Intelligence Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void run('Notifications not updated', () => actions.markAllNotificationsRead())}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {notifications.length === 0 && (
                      <div className="px-4 py-6 text-center text-xs text-slate-500">No notifications yet.</div>
                    )}
                    {notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          if (!n.read) void run('Notification not updated', () => actions.markNotificationRead(n.id));
                          setNotifOpen(false);
                          navigate(n.targetRoute);
                        }}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                          n.read ? 'bg-white' : 'bg-blue-50/35'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-medium text-slate-900">
                            {n.title}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                            {formatRelativeTime(n.createdAt)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                          {n.description}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((o) => !o)}
                className="flex items-center gap-2 pl-1 pr-2 py-1 rounded-md hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-colors"
              >
                <Avatar name={identity.name} src={identity.avatar} size="sm" />
                <div className="hidden xl:block text-left leading-tight">
                  <div className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                    {identity.name}
                  </div>
                  <div className="text-[11px] text-slate-500 whitespace-nowrap">
                    {identity.subtitle}
                  </div>
                </div>
              </button>
              {profileMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-lg shadow-lg p-3 z-50">
                  <div className="text-xs font-semibold text-slate-900">
                    {identity.name}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {identity.role}
                    {authOn && auth.activeWorkspace ? ` · ${auth.activeWorkspace.name}` : ''}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono mt-1 truncate">
                    {identity.email}
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-slate-100 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate('/verification');
                      }}
                      className="w-full text-left px-2 py-1.5 rounded text-xs text-slate-700 hover:bg-slate-50"
                    >
                      Open Verification Queue ({awaitingVerificationCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate('/settings');
                      }}
                      className="w-full text-left px-2 py-1.5 rounded text-xs text-slate-700 hover:bg-slate-50"
                    >
                      Workspace Preferences
                    </button>
                    {authOn && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          void auth.signOut().then(() => navigate('/login', { replace: true }));
                        }}
                        className="w-full text-left px-2 py-1.5 rounded text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sign out
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active Page Canvas */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          <RouteBoundary resetKey={location.pathname}>
            <DataGate>
              <Outlet />
            </DataGate>
          </RouteBoundary>
        </main>
        <footer className="px-4 lg:px-6 pb-4 max-w-[1600px] w-full mx-auto"><LegalLinks prefix="This app uses YouTube API Services. See the" /></footer>
      </div>
    </div>
  );
};
