import React, { useEffect, useRef, useState, useImperativeHandle, forwardRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import {
  Terminal as TerminalIcon,
  RotateCcw,
  Trash2,
  Maximize2,
  Minimize2,
  Wifi,
  WifiOff,
  Plus,
  X,
  RefreshCw
} from 'lucide-react';
import { api, getToken } from '../api';

const ACTIVE_TAB_KEY = 'plonzhost_terminal_active_v1';

function generateSessionId() {
  return `term_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function getTabLabel(cwd, index) {
  if (!cwd) return `Terminal ${index + 1}`;
  const cleaned = cwd.replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  const last = parts[parts.length - 1];
  return last || `Terminal ${index + 1}`;
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

const TerminalPane = forwardRef(function TerminalPane(
  { sessionId, cwd, isActive, onStatusChange, onToast },
  ref
) {
  const terminalRef = useRef(null);
  const xtermInstance = useRef(null);
  const fitAddonInstance = useRef(null);
  const wsInstance = useRef(null);

  const sendPaste = (text) => {
    if (text && wsInstance.current && wsInstance.current.readyState === WebSocket.OPEN) {
      wsInstance.current.send(text);
      onToast?.('Pasted');
    }
  };

  const fitAndResize = () => {
    if (fitAddonInstance.current && xtermInstance.current) {
      try {
        fitAddonInstance.current.fit();
        const { cols, rows } = xtermInstance.current;
        if (wsInstance.current && wsInstance.current.readyState === WebSocket.OPEN) {
          wsInstance.current.send(JSON.stringify({ type: 'resize', cols, rows }));
        }
      } catch (e) {}
    }
  };

  const connect = (resetTerminalView = false) => {
    if (wsInstance.current) {
      try {
        wsInstance.current.close();
      } catch (e) {}
    }

    if (resetTerminalView && xtermInstance.current) {
      xtermInstance.current.reset();
    }

    onStatusChange?.({ connected: false, connecting: true });

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const token = getToken();
    const cwdParam = cwd ? `&cwd=${encodeURIComponent(cwd)}` : '';
    const sessionParam = `&sessionId=${encodeURIComponent(sessionId)}`;
    const wsUrl = `${protocol}//${host}/ws/terminal?token=${encodeURIComponent(token || '')}${cwdParam}${sessionParam}`;

    const ws = new WebSocket(wsUrl);
    wsInstance.current = ws;

    ws.onopen = () => {
      onStatusChange?.({ connected: true, connecting: false });
      setTimeout(fitAndResize, 50);
    };

    ws.onmessage = (event) => {
      if (xtermInstance.current) {
        xtermInstance.current.write(event.data);
      }
    };

    ws.onclose = () => {
      onStatusChange?.({ connected: false, connecting: false });
    };

    ws.onerror = () => {
      onStatusChange?.({ connected: false, connecting: false });
    };
  };

  useImperativeHandle(ref, () => ({
    reconnect: () => connect(true),
    kill: () => {
      try {
        if (wsInstance.current && wsInstance.current.readyState === WebSocket.OPEN) {
          wsInstance.current.send(JSON.stringify({ type: 'kill' }));
        }
      } catch (e) {}
    },
    clear: () => xtermInstance.current?.clear(),
    sendCommand: (cmd) => {
      if (wsInstance.current && wsInstance.current.readyState === WebSocket.OPEN) {
        wsInstance.current.send(cmd + '\r');
      }
    },
    fit: fitAndResize,
    focus: () => xtermInstance.current?.focus()
  }));

  useEffect(() => {
    if (!terminalRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      rightClickSelectsWord: false,
      scrollback: 5000,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      theme: {
        background: '#090d16',
        foreground: '#e2e8f0',
        cursor: '#38bdf8',
        selectionBackground: 'rgba(56, 189, 248, 0.3)',
        black: '#1e293b',
        red: '#f43f5e',
        green: '#10b981',
        yellow: '#f59e0b',
        blue: '#3b82f6',
        magenta: '#d946ef',
        cyan: '#06b6d4',
        white: '#f8fafc',
        brightBlack: '#64748b',
        brightRed: '#fb7185',
        brightGreen: '#34d399',
        brightYellow: '#fbbf24',
        brightBlue: '#60a5fa',
        brightMagenta: '#e879f9',
        brightCyan: '#22d3ee',
        brightWhite: '#ffffff'
      }
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(terminalRef.current);

    xtermInstance.current = term;
    fitAddonInstance.current = fitAddon;

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;
      const isCtrlOrCmd = ev.ctrlKey || ev.metaKey;
      const key = ev.key.toLowerCase();

      if (isCtrlOrCmd && key === 'c' && term.hasSelection()) {
        copyTextToClipboard(term.getSelection()).then((ok) => {
          onToast?.(ok ? 'Copied to clipboard' : 'Copy failed');
        });
        term.clearSelection();
        return false;
      }

      if (isCtrlOrCmd && ev.shiftKey && key === 'c' && term.hasSelection()) {
        copyTextToClipboard(term.getSelection()).then((ok) => {
          onToast?.(ok ? 'Copied to clipboard' : 'Copy failed');
        });
        term.clearSelection();
        return false;
      }

      if (isCtrlOrCmd && ev.shiftKey && key === 'v') {
        if (navigator.clipboard && navigator.clipboard.readText) {
          navigator.clipboard.readText().then((text) => sendPaste(text)).catch(() => {});
          return false;
        }
      }

      return true;
    });

    term.onData((data) => {
      if (wsInstance.current && wsInstance.current.readyState === WebSocket.OPEN) {
        wsInstance.current.send(data);
      }
    });

    setTimeout(fitAndResize, 100);
    connect(false);

    const handleResize = () => {
      fitAndResize();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      // Only detach WebSocket; backend keeps PTY session alive across reloads & devices
      if (wsInstance.current) {
        try {
          wsInstance.current.close();
        } catch (e) {}
      }
      term.dispose();
    };
  }, []);

  useEffect(() => {
    if (isActive) {
      setTimeout(() => {
        fitAndResize();
        xtermInstance.current?.focus();
      }, 60);
    }
  }, [isActive]);

  const handleRightClick = async (e) => {
    e.preventDefault();
    const term = xtermInstance.current;
    if (!term) return;

    if (term.hasSelection()) {
      const selected = term.getSelection();
      const ok = await copyTextToClipboard(selected);
      term.clearSelection();
      onToast?.(ok ? 'Copied to clipboard' : 'Copy failed');
      return;
    }

    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text) {
          sendPaste(text);
        }
        return;
      }
    } catch (err) {}

    const manual = window.prompt(
      'Browser memblokir akses clipboard otomatis di HTTP.\nTekan Ctrl+V di sini untuk paste ke terminal:'
    );
    if (manual !== null && manual.length > 0) {
      sendPaste(manual);
    }
  };

  return (
    <div
      ref={terminalRef}
      onContextMenu={handleRightClick}
      className={`w-full h-full p-2 ${isActive ? 'block' : 'hidden'}`}
      title="Select text lalu klik kanan untuk Copy, klik kanan tanpa seleksi untuk Paste"
    />
  );
});

export default function TerminalView({ initialCwd, openRequest, user, isVisible = true }) {
  const defaultCwd = openRequest?.path || initialCwd || user?.workspacePath || '';
  const paneRefs = useRef({});
  const lastHandledRequestId = useRef(openRequest?.id || null);
  const initializedRef = useRef(false);

  const [tabs, setTabs] = useState([]);
  const [activeTabId, setActiveTabId] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState(null);
  const [syncing, setSyncing] = useState(false);

  const showToast = (msg, duration = 2000) => {
    setToast(msg);
    setTimeout(() => setToast(null), duration);
  };

  const addTab = (targetCwd = user?.workspacePath || '') => {
    const id = generateSessionId();
    setTabs((prev) => [
      ...prev,
      { id, sessionId: id, cwd: targetCwd, label: getTabLabel(targetCwd, prev.length) }
    ]);
    setActiveTabId(id);
    return id;
  };

  // Sync terminal tabs from server so PC 1, PC 2, and HP share the exact same live sessions
  const syncSessionsFromServer = async ({ initial = false, notify = false } = {}) => {
    setSyncing(true);
    try {
      const data = await api.getTerminalSessions();
      const serverSessions = Array.isArray(data?.sessions) ? data.sessions : [];

      if (initial) {
        if (serverSessions.length > 0) {
          const syncedTabs = serverSessions.map((s, idx) => ({
            id: s.sessionId,
            sessionId: s.sessionId,
            cwd: s.cwd || defaultCwd,
            label: getTabLabel(s.cwd, idx)
          }));

          // If user clicked "Open in Terminal" from File Manager before initial sync finished, also open it
          if (openRequest?.path) {
            const existing = syncedTabs.find((t) => t.cwd === openRequest.path);
            if (existing) {
              setTabs(syncedTabs);
              setActiveTabId(existing.id);
              return;
            }
            const reqId = generateSessionId();
            syncedTabs.push({
              id: reqId,
              sessionId: reqId,
              cwd: openRequest.path,
              label: getTabLabel(openRequest.path, syncedTabs.length)
            });
            setTabs(syncedTabs);
            setActiveTabId(reqId);
            return;
          }

          let preferred = null;
          try {
            preferred = localStorage.getItem(ACTIVE_TAB_KEY);
          } catch (e) {}
          const active = syncedTabs.some((t) => t.id === preferred) ? preferred : syncedTabs[0].id;
          setTabs(syncedTabs);
          setActiveTabId(active);
        } else {
          const firstId = generateSessionId();
          setTabs([
            {
              id: firstId,
              sessionId: firstId,
              cwd: defaultCwd,
              label: getTabLabel(defaultCwd, 0)
            }
          ]);
          setActiveTabId(firstId);
        }
      } else if (serverSessions.length > 0) {
        // Merge any sessions opened from another device without disturbing current tabs
        setTabs((prev) => {
          const existingIds = new Set(prev.map((t) => t.sessionId));
          const additions = serverSessions
            .filter((s) => !existingIds.has(s.sessionId))
            .map((s, idx) => ({
              id: s.sessionId,
              sessionId: s.sessionId,
              cwd: s.cwd || defaultCwd,
              label: getTabLabel(s.cwd, prev.length + idx)
            }));
          if (additions.length === 0) return prev;
          if (notify) {
            showToast(`+${additions.length} sesi dari device lain`);
          }
          return [...prev, ...additions];
        });
      }
      if (notify) {
        showToast(`Synced (${serverSessions.length} aktif)`);
      }
    } catch (e) {
      if (initial) {
        const firstId = generateSessionId();
        setTabs([
          {
            id: firstId,
            sessionId: firstId,
            cwd: defaultCwd,
            label: getTabLabel(defaultCwd, 0)
          }
        ]);
        setActiveTabId(firstId);
      }
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    syncSessionsFromServer({ initial: true });
  }, []);

  // Remember last selected tab on this device
  useEffect(() => {
    if (activeTabId) {
      try {
        localStorage.setItem(ACTIVE_TAB_KEY, activeTabId);
      } catch (e) {}
    }
  }, [activeTabId]);

  const closeTab = async (id, e) => {
    if (e) e.stopPropagation();
    paneRefs.current[id]?.kill();
    api.deleteTerminalSession(id).catch(() => {});

    setTabs((prev) => {
      if (prev.length <= 1) {
        const freshId = generateSessionId();
        setActiveTabId(freshId);
        return [
          {
            id: freshId,
            sessionId: freshId,
            cwd: user?.workspacePath || '',
            label: getTabLabel(user?.workspacePath || '', 0)
          }
        ];
      }
      const idx = prev.findIndex((t) => t.id === id);
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id) {
        const fallback = next[Math.max(0, idx - 1)] || next[0];
        setActiveTabId(fallback.id);
      }
      return next;
    });
    delete paneRefs.current[id];
  };

  // Open new terminal tab when File Manager triggers "Open in Terminal"
  useEffect(() => {
    if (!initializedRef.current) return;
    if (!openRequest || !openRequest.id) return;
    if (lastHandledRequestId.current === openRequest.id) return;
    lastHandledRequestId.current = openRequest.id;
    addTab(openRequest.path || user?.workspacePath || '');
  }, [openRequest]);

  // Fit active pane & check for new sessions from other devices when tab becomes visible
  useEffect(() => {
    if (isVisible && initializedRef.current) {
      syncSessionsFromServer({ initial: false });
      setTimeout(() => {
        if (activeTabId) {
          paneRefs.current[activeTabId]?.fit();
          paneRefs.current[activeTabId]?.focus();
        }
      }, 80);
    }
  }, [isVisible, activeTabId]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const activeStatus = statuses[activeTab?.id] || { connected: false, connecting: false };

  const toggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
    setTimeout(() => {
      paneRefs.current[activeTabId]?.fit();
    }, 150);
  };

  return (
    <div
      className={`flex flex-col bg-slate-900 border border-slate-700/80 rounded-xl overflow-hidden shadow-2xl transition-all ${isFullscreen ? 'fixed inset-4 z-50 rounded-xl' : 'h-[75vh]'}`}
    >
      {/* Terminal Titlebar */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-800 border-b border-slate-700 select-none gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="hidden sm:flex items-center gap-1.5 shrink-0">
            <div className="w-3 h-3 rounded-full bg-rose-500/80" />
            <div className="w-3 h-3 rounded-full bg-amber-500/80" />
            <div className="w-3 h-3 rounded-full bg-emerald-500/80" />
          </div>
          <div className="flex items-center gap-2 text-slate-200 text-xs font-semibold shrink-0">
            <TerminalIcon className="w-4 h-4 text-cyan-400" />
            <span>PlonzHost CLI</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs shrink-0">
            {activeStatus.connected ? (
              <span className="flex items-center gap-1 text-emerald-400 bg-emerald-950/60 border border-emerald-500/30 px-2 py-0.5 rounded text-[11px]">
                <Wifi className="w-3 h-3" /> Synced
              </span>
            ) : (
              <span className="flex items-center gap-1 text-rose-400 bg-rose-950/60 border border-rose-500/30 px-2 py-0.5 rounded text-[11px]">
                <WifiOff className="w-3 h-3" /> {activeStatus.connecting ? 'Connecting...' : 'Disconnected'}
              </span>
            )}
          </div>
          {activeTab?.cwd && (
            <span
              className="hidden lg:inline font-mono text-[10px] text-slate-400 bg-slate-900/80 border border-slate-700 px-2 py-0.5 rounded max-w-[220px] truncate"
              title={activeTab.cwd}
            >
              {activeTab.cwd}
            </span>
          )}
        </div>

        {/* Quick Toolbar */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden md:flex items-center gap-1 text-[11px] pr-2 border-r border-slate-700">
            <button
              onClick={() => paneRefs.current[activeTabId]?.sendCommand('node -v')}
              className="px-2 py-0.5 rounded bg-slate-700/70 hover:bg-slate-700 text-slate-300 font-mono transition"
            >
              node -v
            </button>
            <button
              onClick={() => paneRefs.current[activeTabId]?.sendCommand('python3 --version || python --version')}
              className="px-2 py-0.5 rounded bg-slate-700/70 hover:bg-slate-700 text-slate-300 font-mono transition"
            >
              python --version
            </button>
            <button
              onClick={() => paneRefs.current[activeTabId]?.sendCommand('screen -ls')}
              className="px-2 py-0.5 rounded bg-slate-700/70 hover:bg-slate-700 text-slate-300 font-mono transition"
            >
              screen -ls
            </button>
          </div>

          <button
            onClick={() => syncSessionsFromServer({ initial: false, notify: true })}
            disabled={syncing}
            className="flex items-center gap-1 p-1.5 rounded hover:bg-slate-700 text-slate-300 hover:text-emerald-400 transition"
            title="Sync sessions from server (PC / HP)"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => paneRefs.current[activeTabId]?.reconnect()}
            disabled={activeStatus.connecting}
            className="flex items-center gap-1 p-1.5 rounded hover:bg-slate-700 text-slate-300 hover:text-cyan-400 transition"
            title="Reconnect Active Tab"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${activeStatus.connecting ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => paneRefs.current[activeTabId]?.clear()}
            className="p-1.5 rounded hover:bg-slate-700 text-slate-300 hover:text-amber-400 transition"
            title="Clear Active Tab"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={toggleFullscreen}
            className="p-1.5 rounded hover:bg-slate-700 text-slate-300 hover:text-white transition"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Multi-Tab Bar */}
      <div className="flex items-center gap-1 px-2 py-1.5 bg-slate-900/90 border-b border-slate-800 overflow-x-auto select-none">
        {tabs.map((tab) => {
          const isCurrent = tab.id === activeTabId;
          const st = statuses[tab.id];
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTabId(tab.id)}
              className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono transition shrink-0 border ${
                isCurrent
                  ? 'bg-slate-800 text-cyan-300 border-cyan-500/40'
                  : 'bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
              title={tab.cwd || 'Default workspace'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  st?.connected ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
              />
              <span className="max-w-[140px] truncate">{tab.label}</span>
              <span
                onClick={(e) => closeTab(tab.id, e)}
                className="ml-1 p-0.5 rounded hover:bg-rose-500/20 hover:text-rose-400 text-slate-500"
                title="Close & terminate session"
              >
                <X className="w-3 h-3" />
              </span>
            </button>
          );
        })}
        <button
          onClick={() => addTab(user?.workspacePath || '')}
          className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-slate-400 hover:text-cyan-300 hover:bg-slate-800/70 transition shrink-0"
          title="New Terminal Tab (Workspace)"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Workspace</span>
        </button>
        {user?.domainsPath && (
          <button
            onClick={() => addTab(user.domainsPath)}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-slate-400 hover:text-indigo-300 hover:bg-slate-800/70 transition shrink-0"
            title="New Terminal Tab (Domains)"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Domains</span>
          </button>
        )}
      </div>

      {/* Terminal Screen Container */}
      <div className="relative flex-1 w-full h-full bg-[#090d16] overflow-hidden">
        {toast && (
          <div className="pointer-events-none absolute top-3 right-3 z-20 px-2.5 py-1 rounded-md bg-slate-800/95 border border-cyan-500/40 text-cyan-300 text-[11px] font-medium shadow-lg">
            {toast}
          </div>
        )}
        {tabs.map((tab) => (
          <TerminalPane
            key={tab.id}
            ref={(el) => {
              if (el) paneRefs.current[tab.id] = el;
            }}
            sessionId={tab.sessionId}
            cwd={tab.cwd}
            isActive={isVisible && tab.id === activeTabId}
            onStatusChange={(st) =>
              setStatuses((prev) => ({ ...prev, [tab.id]: st }))
            }
            onToast={showToast}
          />
        ))}
      </div>
    </div>
  );
}
