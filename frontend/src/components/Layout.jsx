import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Upload,
  FileCheck,
  MessageSquare,
  GitCompare,
  Blocks,
  BookOpen,
  Menu,
  X,
  Database,
  ChevronRight,
  Home,
  FileCode,
  Moon,
  Sun,
  ArrowLeft,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { endpoints } from '../lib/api';
import { cn } from '../lib/utils';
import { AsciiSentinel } from './ui/ascii-sentinel';
import './CommandTheme.css';

const MAIN_NAV_ITEMS = [
  { id: 'dashboard',     label: 'COMMAND CENTER',     icon: LayoutDashboard, title: 'Executive Command Center' },
  { id: 'audit',         label: 'AUDIT WORKBENCH',    icon: Upload,          title: 'Multi-Vendor Audit Workbench' },
  { id: 'reports',       label: 'COMPLIANCE REPORTS', icon: FileCheck,       title: 'Compliance Reports & Evidence' },
  { id: 'query',         label: 'RAG ASSISTANT',      icon: MessageSquare,   title: 'Sovereign Regulatory Intelligence' },
  { id: 'drift',         label: 'CONFIG DRIFT',       icon: GitCompare,      title: 'Configuration Drift & Regression' },
];

const DOCS_NAV_ITEMS = [
  { id: 'blockchain',    label: 'EVIDENCE LEDGER',    icon: Blocks,          title: 'Blockchain Evidence Ledger' },
  { id: 'frameworks',    label: 'KNOWLEDGE BASE',     icon: BookOpen,        title: 'Regulatory Knowledge Base' },
  { id: 'documentation', label: 'SYSTEM DOCS',        icon: FileCode,        title: 'System Documentation & API Reference' },
];

const NAV_ITEMS = [...MAIN_NAV_ITEMS, ...DOCS_NAV_ITEMS];

export function Layout({ activeTab, onTabChange, children }) {
  const [healthStatus, setHealthStatus] = useState('online');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [light, setLight] = useState(false);

  const isDocsMode = DOCS_NAV_ITEMS.some((d) => d.id === activeTab);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', !light);
  }, [light]);

  useEffect(() => {
    endpoints
      .health()
      .then((res) => {
        setHealthStatus(res.data.status === 'ok' ? 'online' : 'degraded');
      })
      .catch(() => setHealthStatus('offline'));
  }, []);

  const activeItem = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];

  return (
    <div className={cn('cmd-shell min-h-screen flex relative overflow-x-clip', light ? 'is-light' : 'dark')}>
      {/* ── Roaming ASCII + / Packet / Sentinel Background (NO center shield) ── */}
      <div className="fixed inset-0 z-0 pointer-events-none" aria-hidden="true">
        <AsciiSentinel
          fullPage
          showShield={false}
          background={light ? '#f6f6f4' : '#101010'}
          gridColor={light ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.028)'}
          shieldColor={light ? '#334e73' : '#7ea6cc'}
          packetColor={light ? '#64748b' : '#7b8794'}
          wakeColor={light ? '#94a3b8' : '#8a96a6'}
          pulseColor={light ? '#1e3a8a' : '#dbeafe'}
          highlight={light ? '#0f172a' : '#f2f7fc'}
          intensity={light ? 0.55 : 0.65}
        />
      </div>

      {/* ── Left Sidebar ── */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex flex-col justify-between transition-all duration-200 ease-in-out md:translate-x-0 backdrop-blur-xl border-r',
          collapsed ? 'w-[68px]' : 'w-64',
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
        style={{ background: 'var(--cmd-sidebar)', borderColor: 'var(--cmd-border)' }}
      >
        <div>
          {/* Brand Header */}
          <div
            className={cn(
              'h-[72px] border-b flex items-center gap-2',
              collapsed ? 'px-2 justify-center' : 'px-4 justify-between'
            )}
            style={{ borderColor: 'var(--cmd-border)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              {isDocsMode && !collapsed && (
                <button
                  type="button"
                  onClick={() => {
                    onTabChange('dashboard');
                    setMobileOpen(false);
                  }}
                  title="Back to Command Center"
                  aria-label="Back to Command Center"
                  className="p-1.5 rounded-md border transition-colors shrink-0 hover:opacity-100"
                  style={{
                    background: 'var(--cmd-sec-bg)',
                    borderColor: 'var(--cmd-border)',
                    color: 'var(--cmd-ink-strong)',
                  }}
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                className="flex items-center gap-2.5 text-left group min-w-0"
                onClick={() => onTabChange('landing')}
                title="Back to AEGIS Landing Page"
              >
                <img
                  src="/aegis-mark.png"
                  alt="AEGIS"
                  className="cmd-logo-invert w-8 h-8 object-contain shrink-0 transition-transform group-hover:scale-105"
                />
                {!collapsed && (
                  <span
                    className="text-base font-semibold tracking-[0.16em]"
                    style={{ color: 'var(--cmd-ink-strong)' }}
                  >
                    AEGIS
                  </span>
                )}
              </button>
            </div>

            {!collapsed && (
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                className="hidden md:inline-flex p-1.5 rounded-md border transition-colors opacity-75 hover:opacity-100 cursor-pointer"
                style={{
                  borderColor: 'var(--cmd-border)',
                  color: 'var(--cmd-ink-strong)',
                  background: 'var(--cmd-sec-bg)',
                }}
                title="Collapse Sidebar"
                aria-label="Collapse Sidebar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}

            <button
              onClick={() => setMobileOpen(false)}
              className="md:hidden p-1 opacity-70 hover:opacity-100"
              style={{ color: 'var(--cmd-ink-strong)' }}
              aria-label="Close Sidebar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {collapsed && (
            <div className="hidden md:flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setCollapsed(false)}
                className="p-1.5 rounded-md border transition-colors opacity-80 hover:opacity-100 cursor-pointer"
                style={{
                  borderColor: 'var(--cmd-border)',
                  color: 'var(--cmd-ink-strong)',
                  background: 'var(--cmd-sec-bg)',
                }}
                title="Expand Sidebar"
                aria-label="Expand Sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Workspace Navigation — switches cleanly between Main App and Dedicated Docs Section */}
          <div className={cn('space-y-1', collapsed ? 'p-2' : 'p-3')}>
            {isDocsMode ? (
              <>
                {!collapsed && (
                  <div
                    className="px-3 py-2 text-[10px] font-mono uppercase tracking-[0.16em] flex items-center justify-between"
                    style={{ color: 'var(--cmd-subtle)' }}
                  >
                    <span>Docs &amp; Reference</span>
                    <span className="cmd-live-dot w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  </div>
                )}

                {DOCS_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        onTabChange(item.id);
                        setMobileOpen(false);
                      }}
                      title={item.label}
                      className={cn(
                        'w-full flex items-center rounded-lg text-[11px] font-semibold tracking-[0.06em] transition-all text-left border',
                        collapsed ? 'justify-center px-0 py-2.5' : 'gap-3 px-3 py-2.5'
                      )}
                      style={{
                        background: isActive ? 'var(--cmd-active-bg)' : 'transparent',
                        color: isActive ? 'var(--cmd-ink-strong)' : 'var(--cmd-muted)',
                        borderColor: isActive ? 'var(--cmd-border-strong)' : 'transparent',
                      }}
                    >
                      <Icon
                        className="w-4 h-4 shrink-0"
                        style={{ color: isActive ? 'var(--cmd-ink-strong)' : 'var(--cmd-subtle)' }}
                      />
                      {!collapsed && <span>{item.label}</span>}
                      {!collapsed && isActive && (
                        <span
                          className="ml-auto w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ background: 'var(--cmd-ink-strong)' }}
                        />
                      )}
                    </button>
                  );
                })}
              </>
            ) : (
              <>
                {!collapsed && (
                  <div
                    className="px-3 py-2 text-[10px] font-mono uppercase tracking-[0.16em] flex items-center justify-between"
                    style={{ color: 'var(--cmd-subtle)' }}
                  >
                    <span>Navigation</span>
                    <span className="cmd-live-dot w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  </div>
                )}

                {MAIN_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id || (item.id === 'reports' && activeTab === 'report_view');
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        onTabChange(item.id);
                        setMobileOpen(false);
                      }}
                      title={item.label}
                      className={cn(
                        'w-full flex items-center rounded-lg text-[11px] font-semibold tracking-[0.06em] transition-all text-left border',
                        collapsed ? 'justify-center px-0 py-2.5' : 'gap-3 px-3 py-2.5'
                      )}
                      style={{
                        background: isActive ? 'var(--cmd-active-bg)' : 'transparent',
                        color: isActive ? 'var(--cmd-ink-strong)' : 'var(--cmd-muted)',
                        borderColor: isActive ? 'var(--cmd-border-strong)' : 'transparent',
                      }}
                    >
                      <Icon
                        className="w-4 h-4 shrink-0"
                        style={{ color: isActive ? 'var(--cmd-ink-strong)' : 'var(--cmd-subtle)' }}
                      />
                      {!collapsed && <span>{item.label}</span>}
                      {!collapsed && isActive && (
                        <span
                          className="ml-auto w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ background: 'var(--cmd-ink-strong)' }}
                        />
                      )}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* Bottom Sidebar: DOCS Switcher + Session */}
        <div className={cn('border-t space-y-3', collapsed ? 'p-2' : 'p-3')} style={{ borderColor: 'var(--cmd-border)' }}>
          {!isDocsMode && (
            <button
              type="button"
              onClick={() => {
                onTabChange('blockchain');
                setMobileOpen(false);
              }}
              title="DOCS &amp; Evidence Ledger"
              className={cn(
                'w-full flex items-center rounded-lg border transition-all',
                collapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2.5'
              )}
              style={{
                background: 'var(--cmd-card)',
                borderColor: 'var(--cmd-border)',
                color: 'var(--cmd-ink-strong)',
              }}
            >
              <FileCode className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="text-xs font-semibold tracking-[0.14em] uppercase">DOCS</span>}
            </button>
          )}

          <div
            className={cn('pt-2.5 border-t flex items-center', collapsed ? 'justify-center' : 'justify-between')}
            style={{ borderColor: 'var(--cmd-border)' }}
          >
            <div className="flex items-center gap-2.5" title="Auditor Session (ID: 01-SOVEREIGN)">
              <div
                className="w-7 h-7 rounded-full border flex items-center justify-center font-mono font-bold text-[10px] shrink-0"
                style={{ background: 'var(--cmd-active-bg)', borderColor: 'var(--cmd-border-strong)', color: 'var(--cmd-ink-strong)' }}
              >
                AU
              </div>
              {!collapsed && (
                <div>
                  <div className="text-xs font-semibold leading-tight" style={{ color: 'var(--cmd-ink-strong)' }}>
                    Auditor Session
                  </div>
                  <div className="text-[10px] font-mono" style={{ color: 'var(--cmd-subtle)' }}>
                    ID: 01-SOVEREIGN
                  </div>
                </div>
              )}
            </div>

            {!collapsed && (
              <button
                onClick={() => onTabChange('landing')}
                title="Return to Opening Page"
                className="p-1.5 rounded-md border transition-colors"
                style={{ borderColor: 'var(--cmd-border)', color: 'var(--cmd-muted)', background: 'var(--cmd-sec-bg)' }}
                aria-label="Product Landing"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Overlay */}
      {mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-sm md:hidden"
        />
      )}

      {/* ── Main Container ── */}
      <div
        className={cn(
          'flex-1 flex flex-col min-w-0 relative z-10 transition-all duration-200 ease-in-out',
          collapsed ? 'md:pl-[68px]' : 'md:pl-64'
        )}
      >
        {/* Top Header */}
        <header
          className="sticky top-0 z-20 h-[76px] backdrop-blur-xl border-b px-4 sm:px-6 flex items-center justify-between"
          style={{ background: 'var(--cmd-header)', borderColor: 'var(--cmd-border)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="md:hidden p-2 rounded-md border"
              style={{ borderColor: 'var(--cmd-border)', color: 'var(--cmd-ink-strong)' }}
              aria-label="Open Sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="min-w-0">
              <div
                className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.12em]"
                style={{ color: 'var(--cmd-subtle)' }}
              >
                <span>AEGIS</span>
                <ChevronRight className="w-3 h-3 opacity-60" />
                <span style={{ color: 'var(--cmd-ink)' }}>{activeItem.label}</span>
              </div>
              <h1
                className="cmd-serif text-xl sm:text-2xl leading-tight truncate"
                style={{ color: 'var(--cmd-ink-strong)' }}
              >
                {activeItem.title}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLight(v => !v)}
              className="cmd-btn-secondary w-9 h-9 p-0"
              aria-label={light ? 'Switch to dark mode' : 'Switch to light mode'}
              title={light ? 'Dark Mode' : 'Light Mode'}
            >
              {light ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main className="relative z-10 flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
