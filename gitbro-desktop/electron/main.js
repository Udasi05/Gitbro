const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process');

const isDev = process.env.NODE_ENV === 'development'
let mainWindow;
let webuiProcess = null;

function isGitbroRepo(repoPath) {
  try {
    const repoStat = fs.statSync(repoPath);
    if (!repoStat.isDirectory()) return false;
    const metadataPath = path.join(repoPath, '.gitbro');
    const metadataStat = fs.statSync(metadataPath);
    const headPath = path.join(metadataPath, 'HEAD');
    return metadataStat.isDirectory()
      && fs.existsSync(headPath)
      && fs.statSync(path.join(metadataPath, 'objects')).isDirectory()
      && fs.statSync(path.join(metadataPath, 'refs', 'heads')).isDirectory()
      && /^(ref: refs\/heads\/.+|[a-f0-9]{40})$/.test(fs.readFileSync(headPath, 'utf8').trim());
  } catch {
    return false;
  }
}

function getGitbroCliPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'mygit', 'bin', 'gitbro.js')
    : path.join(__dirname, '../../mygit/bin/gitbro.js');
}

function stopRepoServer() {
  if (webuiProcess && !webuiProcess.killed) webuiProcess.kill();
  webuiProcess = null;
}

function waitForWebui(proc, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let output = '';
    let settled = false;
    const timeout = setTimeout(() => finish(new Error('GitBro could not start its local repository service. Close other GitBro windows and try again.')), timeoutMs);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      proc.stdout?.removeListener('data', onStdout);
      proc.stderr?.removeListener('data', onStderr);
      proc.removeListener('error', onError);
      proc.removeListener('exit', onExit);
      error ? reject(error) : resolve(value);
    };
    const onStderr = (chunk) => { output += chunk.toString(); };
    const onStdout = async (chunk) => {
      output += chunk.toString();
      const match = output.match(/GITBRO_SERVER_READY 127\.0\.0\.1:(\d+)/);
      if (!match) return;
      const port = Number(match[1]);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/`);
        const data = await response.json();
        if (!response.ok || data.status !== 'gitbro api running') throw new Error('Local repository service health check failed.');
        finish(null, { port, data });
      } catch (error) {
        finish(new Error(`GitBro could not connect to its local repository service: ${error.message}`));
      }
    };
    const onError = (error) => finish(new Error(`GitBro could not launch its repository service: ${error.message}`));
    const onExit = (code) => finish(new Error(`GitBro repository service stopped during startup${code === null ? '' : ` (code ${code})`}.${output.trim() ? ` ${output.trim()}` : ''}`));
    proc.stdout?.on('data', onStdout);
    proc.stderr?.on('data', onStderr);
    proc.once('error', onError);
    proc.once('exit', onExit);
  });
}

async function launchRepoServer(repoPath) {
  if (typeof repoPath !== 'string' || !repoPath.trim()) {
    return { error: 'Choose a repository folder to continue.' };
  }
  try {
    fs.accessSync(repoPath, fs.constants.R_OK);
  } catch {
    return { error: 'GitBro cannot access this folder. Check that it exists and that your account can read it.' };
  }
  if (!isGitbroRepo(repoPath)) {
    let looksLikeGit = false;
    try { looksLikeGit = fs.existsSync(path.join(repoPath, '.git')); } catch {}
    let hasGitbroMetadata = false;
    try { hasGitbroMetadata = fs.existsSync(path.join(repoPath, '.gitbro')); } catch {}
    return {
      error: looksLikeGit
        ? 'This folder contains a regular Git repository, not a GitBro repository. GitBro needs a .gitbro folder.'
        : hasGitbroMetadata
          ? 'This GitBro repository looks incomplete or damaged. Its .gitbro folder must contain a valid HEAD, objects folder, and refs/heads folder.'
          : 'This is not a GitBro repository folder. Choose a folder containing .gitbro, or initialize it with “gitbro init”.',
    };
  }

  const gitbroJs = getGitbroCliPath();
  if (!fs.existsSync(gitbroJs)) {
    return { error: 'GitBro engine is missing from this installation. Reinstall the desktop app.' };
  }

  stopRepoServer();
  const serverProcess = spawn(process.execPath, [gitbroJs, 'webui', '--port', '0', '--host', '127.0.0.1'], {
    cwd: repoPath,
    // Electron itself hosts Node; this flag starts the CLI as a Node process
    // instead of trying to open it as another Electron application.
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
  });
  webuiProcess = serverProcess;

  serverProcess.on('error', (err) => {
    console.error('Background API Server Error:', err);
  });
  serverProcess.on('exit', () => {
    if (webuiProcess === serverProcess) webuiProcess = null;
  });

  try {
    const { port } = await waitForWebui(serverProcess);
    return { path: repoPath, port, success: true };
  } catch (error) {
    if (webuiProcess === serverProcess) stopRepoServer();
    return { error: error.message };
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    },
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#f4f6f8'
  })

  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:5173').catch((error) => {
      dialog.showErrorBox('GitBro development UI could not start', `Start the desktop development server with “npm.cmd start” in gitbro-desktop, then reopen the app.\n\n${error.message}`);
    })
    mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html')).catch((error) => {
      dialog.showErrorBox('GitBro could not open its interface', `The installed app is missing its interface files. Rebuild or reinstall GitBro Desktop.\n\n${error.message}`);
    })
  }

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    dialog.showErrorBox('GitBro interface stopped unexpectedly', `The app interface stopped (${details.reason}). Close and reopen GitBro. If this keeps happening, reinstall the app.`);
  })
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  stopRepoServer();
  if (process.platform !== 'darwin') app.quit()
})

// === IPC Handlers for GitBro Desktop ===

// 1. Select a Repository Native Dialog
ipcMain.handle('gitbro:selectRepo', async (event) => {
  let result;
  try {
    result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select a GitBro Repository'
    });
  } catch (error) {
    return { error: `GitBro could not open the folder picker: ${error.message}` };
  }

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const selectedPath = result.filePaths[0];
  return launchRepoServer(selectedPath);
});

// 1.5 Open a Specific Repository Directly
ipcMain.handle('gitbro:openRepo', async (event, targetPath) => {
  return launchRepoServer(targetPath);
});


