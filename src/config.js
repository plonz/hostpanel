const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const APPS_FILE = path.join(DATA_DIR, 'apps.json');

const DEFAULT_DOMAINS_PATH = process.env.DOMAINS_PATH || (process.platform === 'win32' ? path.join(ROOT_DIR, 'domains') : '/var/www/domains');
const DEFAULT_WORKSPACE_PATH = process.env.WORKSPACE_PATH || (process.platform === 'win32' ? path.join(ROOT_DIR, 'workspace') : '/var/www/workspace');

function ensureDirSafe(dirPath) {
  try {
    if (dirPath && !fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
  } catch (err) {
    console.warn(`Could not create directory ${dirPath}:`, err.message);
  }
}

// Initialize default config if not exists
function loadConfig() {
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      const existing = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      let changed = false;
      if (!existing.domainsPath) {
        existing.domainsPath = DEFAULT_DOMAINS_PATH;
        changed = true;
      }
      if (!existing.workspacePath) {
        existing.workspacePath = DEFAULT_WORKSPACE_PATH;
        changed = true;
      }
      if (changed) {
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(existing, null, 2), 'utf8');
      }
      ensureDirSafe(existing.domainsPath);
      ensureDirSafe(existing.workspacePath);
      return existing;
    } catch (err) {
      console.error('Error reading config file, using defaults:', err);
    }
  }

  // Default configuration
  const initialPassword = process.env.INITIAL_ADMIN_PASSWORD || 'admin123';
  const salt = bcrypt.genSaltSync(10);
  const hashedPassword = bcrypt.hashSync(initialPassword, salt);

  const defaultConfig = {
    username: process.env.INITIAL_ADMIN_USERNAME || 'admin',
    passwordHash: hashedPassword,
    jwtSecret: process.env.JWT_SECRET || 'panel-secret-' + Math.random().toString(36).substring(2) + Date.now().toString(36),
    port: parseInt(process.env.PORT, 10) || 3000,
    rootPath: process.env.ROOT_PATH || (process.platform === 'win32' ? process.cwd() : '/var/www'),
    domainsPath: DEFAULT_DOMAINS_PATH,
    workspacePath: DEFAULT_WORKSPACE_PATH,
    allowSystemRoot: process.env.ALLOW_SYSTEM_ROOT !== 'false',
    createdAt: new Date().toISOString()
  };

  ensureDirSafe(defaultConfig.domainsPath);
  ensureDirSafe(defaultConfig.workspacePath);
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(defaultConfig, null, 2), 'utf8');
  return defaultConfig;
}

const config = loadConfig();

function updateConfig(newConfig) {
  const current = loadConfig();
  const updated = { ...current, ...newConfig };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(updated, null, 2), 'utf8');
  Object.assign(config, updated);
  return config;
}

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  CONFIG_FILE,
  APPS_FILE,
  config,
  updateConfig,
};
