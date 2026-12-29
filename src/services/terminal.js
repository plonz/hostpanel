const fs = require('fs');
const os = require('os');
const path = require('path');
const { verifyWsToken } = require('../middleware/auth');
const { config } = require('../config');

let nodePty = null;
try {
  nodePty = require('node-pty');
} catch (e) {
  console.warn('node-pty could not be loaded, fallback mode will be used:', e.message);
}

// Persistent terminal sessions (Cloud9-style)
// sessionId -> { id, ptyProcess, cwd, buffer: string[], bufferSize: number, clients: Set<ws>, createdAt, lastActivity, exited }
const sessions = new Map();
const MAX_BUFFER_CHARS = 120000; // ~120 KB scrollback per session

function getDefaultShell() {
  if (process.platform === 'win32') {
    return process.env.COMSPEC || 'powershell.exe';
  }
  return process.env.SHELL || '/bin/bash';
}

function appendToBuffer(session, data) {
  if (!data) return;
  session.buffer.push(data);
  session.bufferSize += data.length;
  while (session.bufferSize > MAX_BUFFER_CHARS && session.buffer.length > 1) {
    const removed = session.buffer.shift();
    session.bufferSize -= removed.length;
  }
}

function destroySession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return false;
  sessions.delete(sessionId);
  try {
    if (session.ptyProcess && !session.exited) {
      session.ptyProcess.kill();
    }
  } catch (e) {}
  for (const client of session.clients) {
    try {
      if (client.readyState === client.OPEN) {
        client.close();
      }
    } catch (e) {}
  }
  session.clients.clear();
  return true;
}

function createPtySession(sessionId, startCwd) {
  const shell = getDefaultShell();

  const session = {
    id: sessionId,
    ptyProcess: null,
    cwd: startCwd,
    buffer: [],
    bufferSize: 0,
    clients: new Set(),
    createdAt: Date.now(),
    lastActivity: Date.now(),
    exited: false,
    exitCode: null
  };

  const broadcast = (data) => {
    session.lastActivity = Date.now();
    appendToBuffer(session, data);
    for (const client of session.clients) {
      if (client.readyState === client.OPEN) {
        client.send(data);
      }
    }
  };

  const handleExit = (exitCode) => {
    session.exited = true;
    session.exitCode = exitCode;
    const msg = `\r\n\x1b[33m[Process exited with code ${exitCode}]\x1b[0m\r\n`;
    broadcast(msg);
    sessions.delete(sessionId);
    for (const client of session.clients) {
      try {
        if (client.readyState === client.OPEN) {
          client.close();
        }
      } catch (e) {}
    }
    session.clients.clear();
  };

  if (nodePty) {
    const ptyProcess = nodePty.spawn(shell, [], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: startCwd,
      env: {
        ...process.env,
        COLORTERM: 'truecolor',
        TERM: 'xterm-256color'
      }
    });

    ptyProcess.onData(broadcast);
    ptyProcess.onExit(({ exitCode }) => handleExit(exitCode));
    session.ptyProcess = ptyProcess;
  } else {
    const { spawn } = require('child_process');
    const cp = spawn(shell, [], {
      cwd: startCwd,
      env: process.env,
      shell: true
    });

    cp.stdout.on('data', (d) => broadcast(d.toString()));
    cp.stderr.on('data', (d) => broadcast(d.toString()));
    cp.on('close', (code) => handleExit(code));

    session.ptyProcess = {
      write: (d) => cp.stdin.write(d),
      resize: () => {},
      kill: () => cp.kill()
    };
  }

  sessions.set(sessionId, session);
  return session;
}

function setupTerminalWebSocket(wss) {
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');
    const userCwd = url.searchParams.get('cwd');
    const rawSessionId = url.searchParams.get('sessionId');

    const user = verifyWsToken(token);
    if (!user) {
      ws.send('\r\n\x1b[31mAuthentication failed. Disconnecting...\x1b[0m\r\n');
      ws.close(4001, 'Unauthorized');
      return;
    }

    let startCwd = config.workspacePath || config.rootPath || process.cwd();
    if (userCwd) {
      try {
        startCwd = path.resolve(userCwd);
      } catch (e) {}
    }
    try {
      if (!fs.existsSync(startCwd)) {
        fs.mkdirSync(startCwd, { recursive: true });
      }
    } catch (e) {
      startCwd = process.cwd();
    }

    const sessionId = (rawSessionId && rawSessionId.trim()) || `term_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    let session = sessions.get(sessionId);
    const isReattach = Boolean(session && !session.exited);

    if (!isReattach) {
      try {
        session = createPtySession(sessionId, startCwd);
      } catch (err) {
        console.error('Failed to spawn pty process:', err);
        ws.send(`\r\n\x1b[31mFailed to start terminal: ${err.message}\x1b[0m\r\n`);
        ws.close();
        return;
      }
    } else {
      // Replay buffered output so ls / running logs reappear immediately on reload
      const replay = session.buffer.join('');
      if (replay && ws.readyState === ws.OPEN) {
        ws.send(replay);
      }
    }

    session.clients.add(ws);
    session.lastActivity = Date.now();

    ws.on('message', (message) => {
      try {
        const str = message.toString();
        if (str.startsWith('{') && str.endsWith('}')) {
          try {
            const parsed = JSON.parse(str);
            if (parsed.type === 'resize' && typeof parsed.cols === 'number' && typeof parsed.rows === 'number') {
              if (session.ptyProcess && session.ptyProcess.resize) {
                session.ptyProcess.resize(Math.max(10, parsed.cols), Math.max(5, parsed.rows));
              }
              return;
            }
            if (parsed.type === 'kill') {
              destroySession(sessionId);
              return;
            }
          } catch (e) {
            // Not a control packet, treat as raw input
          }
        }

        if (session.ptyProcess && !session.exited) {
          session.lastActivity = Date.now();
          session.ptyProcess.write(str);
        }
      } catch (err) {
        console.error('Terminal write error:', err);
      }
    });

    // IMPORTANT: Keep session alive on WS close/reload (Cloud9-style persistence).
    // Session is only killed when user explicitly closes the tab (type: 'kill') or exits the shell.
    const detach = () => {
      if (session) {
        session.clients.delete(ws);
      }
    };

    ws.on('close', detach);
    ws.on('error', (err) => {
      console.error('Terminal WS error:', err);
      detach();
    });
  });
}

function listSessions() {
  const result = [];
  for (const [id, session] of sessions.entries()) {
    if (!session.exited) {
      result.push({
        id,
        sessionId: id,
        cwd: session.cwd,
        createdAt: session.createdAt,
        lastActivity: session.lastActivity,
        clientCount: session.clients.size
      });
    }
  }
  result.sort((a, b) => a.createdAt - b.createdAt);
  return result;
}

module.exports = {
  setupTerminalWebSocket,
  destroySession,
  listSessions
};
