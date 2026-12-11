import { app, BrowserWindow, globalShortcut, dialog, ipcMain, shell, systemPreferences, powerMonitor } from 'electron';
import fs from 'fs';
import os from 'os';
import process from 'process';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { autoUpdater } = require('electron-updater');
const { PDFParse } = require('pdf-parse');
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;

let mainWindow;

const DEV_URL = 'http://localhost:5173';

// Only the app itself (bundled file:// build or the Vite dev server) is trusted.
function isAppUrl(url) {
  try {
    const u = new URL(url);
    if (isDev) return u.origin === DEV_URL;
    return u.protocol === 'file:';
  } catch {
    return false;
  }
}

function openExternalSafely(url) {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') {
      shell.openExternal(url);
    }
  } catch {
    // malformed URL: nothing to open
  }
}

// Reject IPC calls that do not come from the app's own page.
function assertTrustedSender(event) {
  const url = event.senderFrame?.url || '';
  if (!isAppUrl(url)) {
    throw new Error(`Blocked IPC from untrusted origin: ${url}`);
  }
}

// The auto-backup folder must have been chosen by the user via the native dialog.
// It is remembered in userData so it survives restarts.
const approvedBackupFile = () => path.join(app.getPath('userData'), 'approved-backup-folder.json');

function readApprovedBackupFolder() {
  try {
    return JSON.parse(fs.readFileSync(approvedBackupFile(), 'utf-8')).folder || null;
  } catch {
    return null;
  }
}

function writeApprovedBackupFolder(folder) {
  try {
    fs.writeFileSync(approvedBackupFile(), JSON.stringify({ folder }), 'utf-8');
  } catch (e) {
    console.error('Could not store approved backup folder:', e);
  }
}

function readFilesRecursively(dir, rootDirName, baseDir) {
  let results = [];
  try {
    const list = fs.readdirSync(dir);
    for (const file of list) {
      if (file.startsWith('.')) continue;
      const filePath = path.join(dir, file);
      const stat = fs.statSync(filePath);
      if (stat && stat.isDirectory()) {
        results = results.concat(readFilesRecursively(filePath, rootDirName, baseDir));
      } else {
        const ext = path.extname(file).toLowerCase();
        if (ext === '.md' || ext === '.txt') {
          const content = fs.readFileSync(filePath, 'utf-8');
          const relativePath = path.relative(baseDir, filePath);
          const relativeDir = path.dirname(relativePath);
          let folderName = rootDirName;
          if (relativeDir !== '.') {
            const sanitizedRelativeDir = relativeDir.replace(/\\/g, '/');
            folderName = `${rootDirName}/${sanitizedRelativeDir}`;
          }
          results.push({
            name: file,
            content: content,
            folder: folderName,
            timestamp: stat.mtimeMs || Date.now()
          });
        }
      }
    }
  } catch (err) {
    console.error(`Error scanning directory ${dir}:`, err);
  }
  return results;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: 'hiddenInset', // Native traffic lights without hard OSX title bar
    backgroundColor: '#0a0a0c', // Dark mode fallback background
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true, // Preload only uses contextBridge/ipcRenderer, so sandboxing is safe
      devTools: isDev // DevTools in a packaged build would give access to all data behind the app lock
    },
  });

  // Links with target="_blank" / window.open: never open as an in-app window
  // (it would inherit the preload and window.electronAPI). Use the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });

  // Block navigation away from the app inside the main window.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      openExternalSafely(url);
    }
  });

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(() => {

  ipcMain.handle('save-backup', async (event, dataStr) => {
    assertTrustedSender(event);
    const { filePath } = await dialog.showSaveDialog({
      title: 'Save Backup',
      defaultPath: `life_os_backup_${new Date().toISOString().split('T')[0]}.json`,
      filters: [{ name: 'JSON Files', extensions: ['json'] }]
    });
    if (filePath) {
      fs.writeFileSync(filePath, dataStr, 'utf-8');
      return true;
    }
    return false;
  });

  ipcMain.handle('select-auto-backup-folder', async (event) => {
    assertTrustedSender(event);
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Select Auto-Backup Folder',
      properties: ['openDirectory']
    });
    if (filePaths && filePaths.length > 0) {
      writeApprovedBackupFolder(path.resolve(filePaths[0]));
      return filePaths[0];
    }
    return null;
  });

  ipcMain.handle('auto-backup-save', async (event, folderPath, dataStr) => {
    try {
      assertTrustedSender(event);
      if (typeof folderPath !== 'string' || typeof dataStr !== 'string') return false;
      const requested = path.resolve(folderPath);
      let approved = readApprovedBackupFolder();
      if (!approved) {
        // Migration for folders chosen before this check existed (trust on first use)
        approved = requested;
        writeApprovedBackupFolder(approved);
      }
      if (requested !== approved) {
        console.warn('Auto backup blocked: folder was not selected via dialog:', requested);
        return false;
      }
      if (fs.existsSync(folderPath)) {
        const fullPath = path.join(folderPath, 'EOM_AutoBackup.json');
        fs.writeFileSync(fullPath, dataStr, 'utf-8');
        return true;
      }
      return false;
    } catch (e) {
      console.error("Auto backup failed:", e);
      return false;
    }
  });

  ipcMain.handle('load-backup', async (event) => {
    assertTrustedSender(event);
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Load Backup',
      properties: ['openFile'],
      filters: [{ name: 'JSON Files', extensions: ['json'] }]
    });
    if (filePaths && filePaths.length > 0) {
      const dataStr = fs.readFileSync(filePaths[0], 'utf-8');
      return dataStr;
    }
    return null;
  });

  ipcMain.handle('parse-pdf', async (event) => {
    assertTrustedSender(event);
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Select PDF Document',
      properties: ['openFile'],
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }]
    });

    if (filePaths && filePaths.length > 0) {
      try {
        const dataBuffer = fs.readFileSync(filePaths[0]);
        // pdf-parse v2: class-based API (v1's pdfParse(buffer) no longer exists)
        const parser = new PDFParse({ data: dataBuffer });
        let data;
        try {
          data = await parser.getText();
        } finally {
          await parser.destroy();
        }
        return {
          success: true,
          text: data.text,
          fileName: path.basename(filePaths[0])
        };
      } catch (err) {
        console.error("Error parsing PDF:", err);
        return { success: false, error: err.message };
      }
    }
    return { success: false, error: 'No file selected' };
  });

  ipcMain.handle('select-files', async (event) => {
    assertTrustedSender(event);
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Select Text/Markdown Files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Markdown and Text Files', extensions: ['md', 'txt'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    });
    if (filePaths && filePaths.length > 0) {
      const files = [];
      for (const filePath of filePaths) {
        try {
          const content = fs.readFileSync(filePath, 'utf-8');
          const stat = fs.statSync(filePath);
          files.push({
            name: path.basename(filePath),
            content: content,
            folder: 'Inbox',
            timestamp: stat.mtimeMs || Date.now()
          });
        } catch (err) {
          console.error(`Failed to read file ${filePath}:`, err);
        }
      }
      return { success: true, files };
    }
    return { success: false, error: 'No files selected' };
  });

  ipcMain.handle('select-vault-directory', async (event) => {
    assertTrustedSender(event);
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Select Folder / Obsidian Vault',
      properties: ['openDirectory']
    });
    if (filePaths && filePaths.length > 0) {
      const dirPath = filePaths[0];
      const rootDirName = path.basename(dirPath);
      try {
        const files = readFilesRecursively(dirPath, rootDirName, dirPath);
        return { success: true, files };
      } catch (err) {
        console.error("Error reading directory:", err);
        return { success: false, error: err.message };
      }
    }
    return { success: false, error: 'No directory selected' };
  });

  ipcMain.handle('touchid-available', async (event) => {
    assertTrustedSender(event);
    try {
      return process.platform === 'darwin' && systemPreferences.canPromptTouchID();
    } catch {
      return false;
    }
  });

  ipcMain.handle('touchid-prompt', async (event, reason) => {
    assertTrustedSender(event);
    if (process.platform !== 'darwin') return false;
    try {
      const text = typeof reason === 'string' && reason.length < 120 ? reason : 'unlock E.O.M';
      await systemPreferences.promptTouchID(text);
      return true;
    } catch {
      return false; // cancelled or failed
    }
  });

  ipcMain.handle('get-local-ip', async (event) => {
    assertTrustedSender(event);
    const interfaces = os.networkInterfaces();
    for (const interfaceName in interfaces) {
      const addresses = interfaces[interfaceName];
      for (const address of addresses) {
        if (address.family === 'IPv4' && !address.internal) {
          return address.address;
        }
      }
    }
    return 'localhost';
  });

  createWindow();

  // Lock the app when the computer is locked or goes to sleep
  const requestLock = () => {
    BrowserWindow.getAllWindows().forEach((win) => win.webContents.send('app-lock-request'));
  };
  powerMonitor.on('lock-screen', requestLock);
  powerMonitor.on('suspend', requestLock);

  if (!isDev) {
    try {
      autoUpdater.checkForUpdatesAndNotify();

      autoUpdater.on('update-available', () => {
        console.log('Update available.');
      });

      autoUpdater.on('update-downloaded', () => {
        dialog.showMessageBox({
          type: 'info',
          title: 'Update Ready',
          message: 'A new version of E.O.M has been downloaded. Restart to apply?',
          buttons: ['Restart', 'Later']
        }).then((result) => {
          if (result.response === 0) autoUpdater.quitAndInstall();
        });
      });
    } catch (err) {
      console.error('Failed to check for updates:', err);
    }
  }

  // Dev only: DevTools would bypass the app lock, and a global shortcut
  // steals Cmd+Shift+I from other apps.
  if (isDev) {
    globalShortcut.register('CommandOrControl+Shift+I', () => {
      const win = BrowserWindow.getFocusedWindow();
      if (win) {
        win.webContents.toggleDevTools();
      }
    });
  }

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
