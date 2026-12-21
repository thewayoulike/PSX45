import React, { useState, useEffect, useMemo, useRef } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { GoogleAuthButton } from './GoogleAuthButton';
import { AppView, PortfolioType } from '../types';
import {
  LayoutDashboard, History, Bell, Calculator,
  LineChart, Briefcase, Key, X, Search, ChevronDown,
  ChevronsLeft, ChevronsRight, LogOut, Save, Loader2, RefreshCw,
  FolderOpen, ChartCandlestick, CheckCircle2, Radar, TrendingUp, Sparkles, Star, Layers, GitCompare,
  LayoutGrid, UsersRound, FlaskConical, Beaker, UserRound, MessageSquare, CirclePlay, Globe2, Plug
} from 'lucide-react';
import { Logo } from './ui/Logo';
import {
  formatPendingAge,
  isCloudConflictError,
  shortenCloudError,
  shortenRevision,
  syncHealthStatus,
} from '../utils/cloudSyncHealth';

interface SidebarProps {
  currentView: AppView;
  onViewChange: (view: AppView) => void;
  portfolioType?: PortfolioType;
  isOpen: boolean;
  onClose: () => void;
  isSidebarCollapsed: boolean;
  onToggleCollapse: () => void;
  driveUser: any | null;
  authUser?: { name?: string; email: string } | null; // email/password (Supabase) user
  isOwner?: boolean; // owner-only admin items
  onLogin: () => void;
  onLogout: () => void;
  isCloudSyncing: boolean;
  cloudSyncError?: string | null;
  lastCloudSave?: string | null;
  pendingRevision?: string | null;
  pendingQueuedAt?: string | null;
  onCloudRetry?: () => void;
  onDownloadPending?: () => void;
  onLoadCloud?: () => void;
  hasApiKeys: boolean;
  /** Shown as a small count next to Holdings. */
  holdingsCount?: number;
}

interface Leaf { id: AppView; label: string; icon: React.ReactNode; alert?: boolean; count?: number; }
interface NavSection { key: string; label: string; items: Leaf[]; }

/** Which menu sections the user folded away. */
const SHUT_SECTIONS_KEY = 'psx_sidebar_shut_sections';

export const Sidebar: React.FC<SidebarProps> = ({
  currentView, onViewChange, portfolioType = 'PSX',
  isOpen, onClose,
  isSidebarCollapsed, onToggleCollapse, driveUser, authUser, isOwner, onLogin, onLogout, isCloudSyncing, hasApiKeys, holdingsCount,
  cloudSyncError, lastCloudSave, pendingRevision, pendingQueuedAt, onCloudRetry, onDownloadPending, onLoadCloud
}) => {
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [syncPopoverOpen, setSyncPopoverOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    drawer.toggleAttribute('inert', !isDesktop && !isOpen);
    if (isDesktop || !isOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(drawer.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, select, [tabindex="0"]'))
      .filter(el => el.getClientRects().length > 0);
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key !== 'Tab') return;
      const list = focusable(), first = list[0], last = list[list.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    drawer.addEventListener('keydown', onKey);
    return () => { drawer.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [isDesktop, isOpen]);

  const isFundPortfolio = portfolioType === 'MUTUAL_FUND';

  // One flat list of sections, always open: no group chevrons to hunt through.
  const sections: NavSection[] = useMemo(() => {
    const overview: Leaf[] = [
      { id: 'DASHBOARD', label: 'Dashboard', icon: <LayoutDashboard size={20} /> },
      { id: 'HOLDINGS', label: isFundPortfolio ? 'Fund Holdings' : 'Holdings', icon: <FolderOpen size={20} />, count: holdingsCount },
    ];
    if (!isFundPortfolio) overview.push({ id: 'WATCHLIST', label: 'Watchlist', icon: <Star size={20} /> });

    const markets: Leaf[] = [{ id: 'MARKETS', label: 'Markets', icon: <Globe2 size={20} /> }];
    if (!isFundPortfolio) {
      markets.push(
        { id: 'CHARTS', label: 'Charts', icon: <ChartCandlestick size={20} /> },
        { id: 'SIGNALS', label: 'Market Signals', icon: <Radar size={20} /> },
      );
    }
    markets.push({ id: 'INSIDERS', label: 'Insider Trades', icon: <UsersRound size={20} /> });
    if (!isFundPortfolio) {
      markets.push(
        { id: 'STOCKS', label: 'Stocks', icon: <LineChart size={20} /> },
        { id: 'SECTOR', label: 'Sector', icon: <Layers size={20} /> },
      );
    }

    const tools: Leaf[] = [{ id: 'CALCS', label: 'Calculators', icon: <Calculator size={20} /> }];
    if (!isFundPortfolio) {
      tools.push(
        { id: 'ALERTS', label: 'Price Alerts', icon: <Bell size={20} /> },
        { id: 'AI_AGENT', label: 'PSX Assistant', icon: <Sparkles size={20} /> },
        { id: 'CALCULATOR', label: 'Fair Value Calc', icon: <Calculator size={20} /> },
      );
    }

    const testing: Leaf[] = [{ id: 'PRACTICE', label: 'Practice Trading', icon: <FlaskConical size={20} /> }];
    if (!isFundPortfolio) {
      testing.push(
        { id: 'SIMULATOR', label: 'Trading Simulator', icon: <TrendingUp size={20} /> },
        { id: 'BACKTEST', label: 'Strategy Backtest', icon: <GitCompare size={20} /> },
        { id: 'TRADING_LAB', label: 'Intraday Lab', icon: <Beaker size={20} /> },
      );
    }

    return [
      { key: 'Overview', label: 'Overview', items: overview },
      { key: 'Markets', label: 'Markets & Research', items: markets },
      { key: 'Tools', label: 'Tools', items: tools },
      { key: 'Testing', label: 'Testing', items: testing },
      {
        key: 'Reports', label: 'Reports', items: [
          { id: 'REALIZED', label: 'Realized P&L', icon: <CheckCircle2 size={20} /> },
          { id: 'HISTORY', label: 'Transactions', icon: <History size={20} /> },
        ]
      },
      {
        key: 'Settings', label: 'Settings', items: [
          { id: 'HOW_IT_WORKS', label: 'How it works', icon: <CirclePlay size={20} /> },
          { id: 'PROFILE_SETTINGS', label: 'Profile & Security', icon: <UserRound size={20} /> },
          { id: 'AI_CONNECT', label: 'AI assistant (Claude, ChatGPT)', icon: <Plug size={20} /> },
          { id: 'SUGGESTIONS', label: 'Suggestions', icon: <MessageSquare size={20} /> },
          { id: 'DASH_CUSTOMIZE', label: 'Dashboard Layout', icon: <LayoutGrid size={20} /> },
          ...(isOwner ? [{ id: 'ADMIN_USERS' as AppView, label: 'Users', icon: <UsersRound size={20} /> }] : []),
          { id: 'BROKERS', label: isFundPortfolio ? 'Bank / Account' : 'Broker Setup', icon: <Briefcase size={20} /> },
          { id: 'API_KEYS', label: 'API Keys', icon: <Key size={20} />, alert: !hasApiKeys },
        ]
      },
    ];
  }, [isFundPortfolio, isOwner, hasApiKeys, holdingsCount]);

  const isCollapsed = isSidebarCollapsed && !isOpen;

  // Each section can be folded away by clicking its heading. Sections start open;
  // the ones folded shut are remembered, so the menu looks the same next visit.
  const [shutSections, setShutSections] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(SHUT_SECTIONS_KEY) || '{}') || {}; } catch { return {}; }
  });
  const sectionOfView = useMemo(() => {
    const map: Record<string, string> = {};
    sections.forEach(s => s.items.forEach(i => { map[i.id] = s.key; }));
    return map;
  }, [sections]);

  const toggleSection = (key: string) => setShutSections(prev => {
    const next = { ...prev, [key]: !prev[key] };
    try { localStorage.setItem(SHUT_SECTIONS_KEY, JSON.stringify(next)); } catch { /* Remembering is a nicety. */ }
    return next;
  });

  // Opening a page always shows it, even if its section was folded away.
  useEffect(() => {
    const key = sectionOfView[currentView];
    if (!key) return;
    setShutSections(prev => {
      if (!prev[key]) return prev;
      const next = { ...prev, [key]: false };
      try { localStorage.setItem(SHUT_SECTIONS_KEY, JSON.stringify(next)); } catch { /* Remembering is a nicety. */ }
      return next;
    });
  }, [currentView, sectionOfView]);

  // Menu search: type a few letters instead of scrolling. Ctrl+K (⌘K on a Mac) jumps here.
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return sections.flatMap(s => s.items.filter(i => i.label.toLowerCase().includes(q)).map(i => ({ ...i, section: s.label })));
  }, [query, sections]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (isSidebarCollapsed && !isOpen) onToggleCollapse();
      // Wait for the wider sidebar to render before focusing the box.
      requestAnimationFrame(() => searchRef.current?.focus());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isSidebarCollapsed, isOpen, onToggleCollapse]);

  const handleNavClick = (id: AppView) => {
    setQuery('');
    onViewChange(id);
    if (window.innerWidth < 1024) onClose();
  };

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); setQuery(''); searchRef.current?.blur(); }
    if (event.key === 'Enter' && matches?.length) { event.preventDefault(); handleNavClick(matches[0].id); }
  };

  // A single clickable nav row.
  const NavButton = ({ item }: { item: Leaf }) => {
    const isActive = currentView === item.id;
    return (
      <button
        title={isCollapsed ? item.label : undefined}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => handleNavClick(item.id)}
        className={`relative w-full flex items-center rounded-lg font-semibold text-sm transition-colors duration-150 outline-none
          ${isCollapsed ? 'justify-center px-0 py-2.5' : 'gap-3 px-3 py-2'}
          ${isActive
            ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/70 hover:text-slate-900 dark:hover:bg-slate-800/50 dark:hover:text-slate-200'}`}
      >
        {isActive && <span aria-hidden className={`absolute top-1.5 bottom-1.5 w-1 rounded-full bg-emerald-500 ${isCollapsed ? 'left-0' : '-left-3'}`} />}
        <span className="relative flex-shrink-0">
          <span className={isActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}>{item.icon}</span>
          {item.alert && <span className="absolute -top-1 -right-1 w-2 h-2 bg-rose-500 rounded-full animate-ping" />}
        </span>
        {!isCollapsed && (
          <>
            <span className={`truncate ${item.alert ? 'text-rose-500 font-bold' : ''}`}>{item.label}</span>
            {item.count != null && item.count > 0 && (
              <span className="ml-auto shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">{item.count}</span>
            )}
          </>
        )}
      </button>
    );
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40 lg:hidden transition-opacity"
          onClick={onClose}
        />
      )}

      {/* Sidebar Container */}
      <div ref={drawerRef} role={!isDesktop && isOpen ? 'dialog' : 'navigation'}
        aria-label="Main navigation" aria-modal={!isDesktop && isOpen ? true : undefined}
        aria-hidden={!isDesktop && !isOpen}
        className={`
        fixed lg:static inset-y-0 left-0 z-50
        bg-white dark:bg-slate-900 border-r border-slate-200/60 dark:border-slate-800/60
        shadow-[4px_0_24px_rgba(0,0,0,0.02)] dark:shadow-[4px_0_24px_rgba(0,0,0,0.2)]
        transform transition-all duration-300 ease-in-out
        flex flex-col h-[100dvh] overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]
        ${isCollapsed ? 'w-24' : 'w-64'}
        ${isOpen ? 'translate-x-0 w-64' : '-translate-x-full lg:translate-x-0'}
      `}>

        {/* Header / Logo Area */}
        <div className={`relative flex flex-col items-center justify-center border-b border-slate-100 dark:border-slate-800/60 shrink-0 transition-all duration-300 ${isCollapsed ? 'py-6 min-h-[90px]' : 'p-6 mb-2 min-h-[120px]'}`}>

          <div className="flex-shrink-0">
              <Logo variant={isCollapsed ? 'icon' : 'stacked'} />
          </div>


          <button
            onClick={onClose}
            aria-label="Close menu"
            className="lg:hidden absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 rounded-full transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Search the menu */}
        {!isCollapsed && (
          <div className="px-3 pt-3 pb-1 shrink-0">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={onSearchKeyDown}
                aria-label="Search the menu"
                placeholder="Search menu... (Ctrl+K)"
                className="w-full bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-700 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/15 transition-all"
              />
            </div>
          </div>
        )}

        {/* Navigation Area */}
        <nav aria-label="Sections" className="flex-1 overflow-y-auto py-2 custom-scrollbar">

          {matches ? (
            /* Search results, in menu order */
            <div className="space-y-1 px-3">
              <p className="px-3 pt-1 pb-2 text-[11px] text-slate-400 dark:text-slate-500">
                {matches.length ? 'Press Enter to open the first one.' : 'Nothing in the menu matches that. Try a shorter word.'}
              </p>
              {matches.map(item => (
                <div key={item.id}>
                  <NavButton item={item} />
                  <span className="block px-3 pb-1 text-[10px] uppercase tracking-wider text-slate-400 dark:text-slate-600">{item.section}</span>
                </div>
              ))}
            </div>
          ) : (
            sections.map((section, si) => (
              <div key={section.key} className={si > 0 ? 'mt-5' : ''}>
                {isCollapsed
                  ? si > 0 && <div className="mb-2 mx-5 border-t border-slate-100 dark:border-slate-800/60" />
                  : <button
                      onClick={() => toggleSection(section.key)}
                      aria-expanded={!shutSections[section.key]}
                      title={shutSections[section.key] ? `Show ${section.label}` : `Hide ${section.label}`}
                      className="w-full flex items-center justify-between gap-1.5 px-5 mb-1.5 text-left font-display font-bold text-[10px] uppercase tracking-[0.1em] text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 transition-colors outline-none"
                    >
                      {/* One line, trimmed with … if the sidebar is narrow: a wrapped heading looked broken. */}
                      <span className="truncate">{section.label}</span>
                      <ChevronDown size={13} className={`shrink-0 transition-transform duration-200 ${shutSections[section.key] ? '-rotate-90' : ''}`} />
                    </button>}
                <div className={`space-y-0.5 px-3 overflow-hidden transition-all duration-200 ease-in-out ${!isCollapsed && shutSections[section.key] ? 'max-h-0 opacity-0' : 'max-h-[700px] opacity-100'}`}>
                  {section.items.map(item => <NavButton key={item.id} item={item} />)}
                </div>
              </div>
            ))
          )}
        </nav>

        {/* User Profile & Collapse Area */}
        <div className="border-t border-slate-200/60 dark:border-slate-800/60 flex flex-col bg-slate-50/50 dark:bg-[#0f0f0f]/50 shrink-0 transition-all p-3 gap-1">

            {driveUser ? (
                <div className={`flex ${isCollapsed ? 'flex-col items-center' : 'flex-col'} gap-1`}>
                    {(() => {
                      const hasPending = !!pendingRevision;
                      const hasConflict = isCloudConflictError(cloudSyncError);
                      const status = syncHealthStatus({
                        isSyncing: isCloudSyncing,
                        error: cloudSyncError ?? null,
                        lastSave: lastCloudSave ?? null,
                        hasPending,
                      });
                      const statusTone = status === 'Not synced' || status === 'Pending' || hasConflict
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400';
                      const pendingMeta = hasPending
                        ? `${pendingQueuedAt ? formatPendingAge(pendingQueuedAt) : '…'} · ${shortenRevision(pendingRevision!)}`
                        : null;
                      const loadLatest = () => onLoadCloud?.();
                      const syncActions = (
                        <>
                          {!hasConflict && <button
                            type="button"
                            onClick={onCloudRetry}
                            disabled={isCloudSyncing}
                            className="flex-1 min-h-[44px] bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-bold py-1.5 rounded-lg"
                          >
                            Retry
                          </button>}
                          <button
                            type="button"
                            onClick={loadLatest}
                            disabled={isCloudSyncing}
                            className={`flex-1 min-h-[44px] disabled:opacity-50 text-xs font-bold py-1.5 px-2 rounded-lg ${hasConflict ? 'bg-sky-600 hover:bg-sky-700 text-white' : 'border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200'}`}
                          >
                            {isCloudSyncing && hasConflict ? 'Working…' : hasConflict ? 'Load Google Drive' : 'Load latest'}
                          </button>
                        </>
                      );

                      if (isCollapsed) {
                        return (
                          <>
                            <div className="relative">
                              {driveUser.picture ? (
                                <img src={driveUser.picture} alt="User" className="w-10 h-10 rounded-xl border border-emerald-200 dark:border-emerald-900 shadow-sm" />
                              ) : (
                                <div className="w-10 h-10 bg-emerald-100 dark:bg-emerald-900/50 rounded-xl flex items-center justify-center text-emerald-700 dark:text-emerald-400 font-bold shadow-sm">
                                  {driveUser.name?.[0]}
                                </div>
                              )}
                              {(cloudSyncError || hasPending) && (
                                <span className="absolute -right-0.5 -top-0.5 w-3 h-3 rounded-full bg-amber-500 border-2 border-slate-50 dark:border-[#0f0f0f]" aria-hidden />
                              )}
                              {!cloudSyncError && !hasPending && lastCloudSave && (
                                <span className="absolute -right-0.5 -top-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-slate-50 dark:border-[#0f0f0f]" aria-hidden />
                              )}
                            </div>
                            {(
                              <div className="relative flex flex-col items-center gap-1.5 w-full">
                                <button
                                  type="button"
                                  aria-label={hasConflict || (!cloudSyncError && !hasPending) ? 'Load latest from Google Drive' : 'Retry cloud save'}
                                  title={cloudSyncError ? shortenCloudError(cloudSyncError) : 'Pending local changes'}
                                  onClick={hasConflict || (!cloudSyncError && !hasPending) ? loadLatest : onCloudRetry}
                                  disabled={isCloudSyncing}
                                  className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300/70 dark:border-amber-500/40 text-amber-600 dark:text-amber-400 flex items-center justify-center disabled:opacity-50"
                                >
                                  {isCloudSyncing ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                                </button>
                                <Popover.Root open={syncPopoverOpen} onOpenChange={setSyncPopoverOpen}><Popover.Trigger asChild><button
                                  type="button"
                                  title="Sync details"
                                  className="min-h-[32px] text-[10px] font-bold text-slate-500 underline"
                                >
                                  Details
                                </button></Popover.Trigger>
                                <Popover.Portal>
                                  <Popover.Content side="right" align="end" sideOffset={14} collisionPadding={12} aria-label="Cloud sync details" className="z-[100] w-64 max-w-[calc(100vw_-_24px)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-3 shadow-lg">
                                    <div className={`text-[10px] font-bold uppercase tracking-widest ${statusTone}`}>{status}{pendingMeta ? ` · ${pendingMeta}` : ''}</div>
                                    {cloudSyncError && <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 mb-2">{shortenCloudError(cloudSyncError)}</p>}
                                    <div className="flex gap-1.5">{syncActions}</div>
                                    {hasPending && <button type="button" onClick={onDownloadPending} className="mt-2 min-h-[44px] text-xs text-slate-600 dark:text-slate-300 underline w-full text-left">Download local copy</button>}
                                  </Popover.Content>
                                </Popover.Portal></Popover.Root>
                              </div>
                            )}
                          </>
                        );
                      }

                      return (
                        <>
                          <div className="flex items-center gap-3 w-full">
                            {driveUser.picture ? (
                              <img src={driveUser.picture} alt="User" className="w-10 h-10 rounded-xl border border-emerald-200 dark:border-emerald-900 flex-shrink-0 shadow-sm" />
                            ) : (
                              <div className="w-10 h-10 bg-emerald-100 dark:bg-emerald-900/50 rounded-xl flex items-center justify-center text-emerald-700 dark:text-emerald-400 font-bold flex-shrink-0 shadow-sm">
                                {driveUser.name?.[0]}
                              </div>
                            )}
                            <div className="flex flex-col min-w-0 overflow-hidden flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className={`text-[10px] font-bold uppercase tracking-widest flex items-center gap-1 ${statusTone}`}>
                                  {isCloudSyncing ? <Loader2 size={10} className="animate-spin shrink-0" /> : <Save size={10} className="shrink-0" />}
                                  {status}
                                </span>
                                {pendingMeta && <span className="text-[10px] text-slate-500 shrink-0">{pendingMeta}</span>}
                              </div>
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">{driveUser.name}</span>
                            </div>
                          </div>
                          {(cloudSyncError || hasPending) && (
                            <div role="alert" className="w-full space-y-2">
                              {cloudSyncError && (
                                <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-snug">{shortenCloudError(cloudSyncError)}</p>
                              )}
                              <div className="flex gap-1.5">{syncActions}</div>
                              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                                <span>{lastCloudSave ? `Last OK · ${new Date(lastCloudSave).toLocaleString()}` : 'Not yet saved to cloud'}</span>
                                {hasPending && <button type="button" onClick={onDownloadPending} className="underline shrink-0">Download local copy</button>}
                              </div>
                            </div>
                          )}
                          {!cloudSyncError && !hasPending && lastCloudSave && (
                            <p className="text-[10px] text-slate-500">Last saved: {new Date(lastCloudSave).toLocaleString()}</p>
                          )}
                        </>
                      );
                    })()}
                    <div className="flex items-center gap-1 w-full">
                    {!isCollapsed && !cloudSyncError && !pendingRevision && <button type="button" onClick={onLoadCloud} disabled={isCloudSyncing} className="flex-1 min-h-[44px] text-[11px] font-semibold text-sky-700 dark:text-sky-400 underline disabled:opacity-50">Load latest from Drive</button>}
                    <button
                        onClick={onLogout}
                        title={isCollapsed ? "Sign Out" : undefined}
                        className={`flex items-center justify-center min-h-[44px] text-xs text-rose-500 hover:text-rose-600 dark:hover:text-rose-400 font-bold transition-all rounded-xl ${isCollapsed || cloudSyncError || pendingRevision ? 'w-full' : 'shrink-0'} ${isCollapsed ? 'p-2.5 hover:bg-rose-50 dark:hover:bg-rose-500/10' : 'gap-1.5 px-2 py-2 hover:bg-rose-50 dark:hover:bg-rose-500/10'}`}
                    >
                        <LogOut size={18} className="shrink-0" />
                        {!isCollapsed && <span>Sign Out</span>}
                    </button>
                    </div>

                </div>
            ) : authUser ? (
                /* Signed in with email/password (no Drive yet) */
                <div className={`flex ${isCollapsed ? 'flex-col items-center' : 'flex-col'} gap-1`}>
                    <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'} w-full`}>
                        <div className="w-10 h-10 bg-indigo-100 dark:bg-indigo-900/50 rounded-xl flex items-center justify-center text-indigo-700 dark:text-indigo-400 font-bold flex-shrink-0 shadow-sm uppercase">
                            {(authUser.name || authUser.email)?.[0]}
                        </div>
                        {!isCollapsed && (
                            <div className="flex flex-col min-w-0 overflow-hidden">
                                <span className="text-[10px] text-amber-600 dark:text-amber-400 font-bold uppercase tracking-widest">Drive not connected</span>
                                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">{authUser.name || authUser.email}</span>
                            </div>
                        )}
                    </div>

                    <GoogleAuthButton
                        compact={isCollapsed}
                        onClick={onLogin}
                        title={isCollapsed ? "Connect Google Drive" : undefined}
                        className={`flex items-center justify-center gap-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-bold shadow-sm border border-slate-200 dark:border-slate-700 transition-all w-full ${isCollapsed ? 'p-2.5' : 'px-3 py-2.5 text-xs'}`}
                    >
                        <img src="https://www.svgrepo.com/show/475656/google-color.svg" className="w-4 h-4 flex-shrink-0" alt="Google" />
                        {!isCollapsed && <span>Connect Drive · load portfolio</span>}
                    </GoogleAuthButton>

                    <button
                        onClick={onLogout}
                        title={isCollapsed ? "Sign Out" : undefined}
                        className={`flex items-center justify-center text-xs text-rose-500 hover:text-rose-600 dark:hover:text-rose-400 font-bold transition-all w-full rounded-xl ${isCollapsed ? 'p-2.5 hover:bg-rose-50 dark:hover:bg-rose-500/10' : 'gap-2 px-2 py-2 hover:bg-rose-50 dark:hover:bg-rose-500/10'}`}
                    >
                        <LogOut size={18} className="shrink-0" />
                        {!isCollapsed && <span>Sign Out</span>}
                    </button>
                </div>
            ) : (
                <GoogleAuthButton
                    compact={isCollapsed}
                    onClick={onLogin}
                    title={isCollapsed ? "Sign in with Google" : undefined}
                    className={`flex items-center justify-center gap-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-bold shadow-sm border border-slate-200 dark:border-slate-700 transition-all ${isCollapsed ? 'p-3' : 'px-4 py-2.5 w-full'}`}
                >
                    <img src="https://www.svgrepo.com/show/475656/google-color.svg" className="w-5 h-5 flex-shrink-0" alt="Google" />
                    {!isCollapsed && <span>Sign in</span>}
                </GoogleAuthButton>
            )}

            <button
                onClick={onToggleCollapse}
                className={`w-full min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all ${isCollapsed ? 'p-2.5' : 'py-2 gap-2'}`}
                title={isCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
            >
                {isCollapsed ? <ChevronsRight size={22} className="shrink-0" /> : <ChevronsLeft size={22} className="shrink-0" />}
                {!isCollapsed && <span className="font-bold text-sm">Collapse Sidebar</span>}
            </button>
        </div>

      </div>
    </>
  );
};
