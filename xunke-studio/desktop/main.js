import {app, BrowserWindow, clipboard, dialog, Menu, session, shell} from 'electron';
import fs from 'node:fs/promises';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {desktopArguments, downloadName, externalNavigation, localNavigation, startLocalService} from './local-service.js';
import {runDesktopSmoke, writeSmokeReport} from './smoke.js';
import {startFrameCapture} from './frame-capture.js';
import {startExtensionBridge} from './extension-bridge.js';

const desktopRoot = path.dirname(fileURLToPath(import.meta.url));
const productName = '寻客';
let options;
let service;
let extensionBridge;
let bridgeStarting;
let mainWindow;
let allowQuit = false;
let quitRequest;
let reportingFatal = false;
let expectedDownload;
let stopFrameCapture = async () => {};

try {
  options = desktopArguments(process.argv);
  app.setName(productName);
  const normalProfile = path.join(app.getPath('appData'), 'Local Lead Studio');
  const profile = options.userDataDir || (options.smoke ? path.join(normalProfile, 'smoke-profile') : normalProfile);
  mkdirSync(profile, {recursive: true});
  app.setPath('userData', profile);
} catch (error) {
  dialog.showErrorBox('寻客无法启动', error.message);
  app.exit(1);
}

const dataDir = options ? path.join(app.getPath('userData'), 'data') : '';
const smokeOutput = options?.smokeOutput || (options ? path.join(app.getPath('userData'), 'desktop-smoke.json') : '');

async function showError(message, detail = '') {
  if (options?.smoke) return;
  const settings = {type: 'error', title: productName, message, detail: String(detail).slice(0, 1800), buttons: ['知道了'], noLink: true};
  if (mainWindow && !mainWindow.isDestroyed()) await dialog.showMessageBox(mainWindow, settings);
  else await dialog.showMessageBox(settings);
}

async function openExternal(value) {
  const url = externalNavigation(value);
  if (!url) return;
  try {await shell.openExternal(url);} catch (error) {await showError('无法打开外部链接', error.message);}
}

async function openDataDirectory() {
  try {const error = await shell.openPath(dataDir);if (error) throw Error(error);} catch (error) {await showError('无法打开数据目录', error.message);}
}

async function openExtensionDirectory() {
  const extensionDirectory = app.isPackaged ? path.join(process.resourcesPath, 'chrome-extension') : path.join(app.getAppPath(), 'chrome-extension');
  try {const error = await shell.openPath(extensionDirectory);if (error) throw Error(error);} catch (error) {await showError('无法打开 Chrome 插件目录', error.message);return;}
  await dialog.showMessageBox(mainWindow, {type: 'info', title: '安装 Chrome 插件', message: '在 Chrome 中加载寻客采集插件', detail: '打开 Chrome 的扩展程序管理页，开启开发者模式，选择“加载已解压的扩展程序”，选中刚打开的 chrome-extension 文件夹。\n\n打开插件后按照提示连接当前桌面软件，并在桌面确认配对。采集来自你在 Chrome 中访问的页面。', buttons: ['复制扩展程序管理地址', '关闭'], defaultId: 0, cancelId: 1, noLink: true}).then(result => {if (result.response === 0) clipboard.writeText('chrome://extensions/');});
}

async function showInstructions() {
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'info', title: '寻客使用说明', message: '开始一次客户研究', noLink: true,
    detail: '1. 在帮助菜单打开 Chrome 采集插件目录，按指引在 Chrome 中加载插件。\n2. 在插件中连接桌面软件，回到寻客确认配对。\n3. 使用 Chrome 访问地图或客户页面，在插件中采集并发送到桌面端。\n4. 在服务设置保存兼容模型 URL、API Key 和模型名称，然后分析线索并导出 Excel。\n\nGoogle Places API 模式可选，需要另行填写 Google API Key。照片估算需要支持图像输入的模型。\n\n首次体验可直接使用演示数据。任务与设置保存在本机，外部 API 可能收费。关闭正在执行的任务会请求确认，退出后保留已完成结果。\n\n数据目录\n' + dataDir,
    buttons: ['打开完整说明', '打开数据目录', '关闭'], defaultId: 2, cancelId: 2,
  });
  if (result.response === 1) await openDataDirectory();
  if (result.response === 0) {
    try {
      const docs = path.join(app.getPath('userData'), 'docs');await fs.mkdir(docs, {recursive: true});
      const target = path.join(docs, '寻客使用说明.txt');
      const source = await fs.readFile(path.join(app.getAppPath(), 'README.md'), 'utf8');
      await fs.writeFile(target, '\uFEFF' + source, 'utf8');
      const error = await shell.openPath(target);if (error) throw Error(error);
    } catch (error) {await showError('无法打开完整说明', error.message);}
  }
}

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label: '文件', submenu: [
      {label: '打开数据目录', click: () => void openDataDirectory()},
      {type: 'separator'},
      {label: '退出寻客', accelerator: 'Alt+F4', click: () => void requestQuit()},
    ]},
    {label: '编辑', submenu: [{role: 'undo', label: '撤销'}, {role: 'redo', label: '重做'}, {type: 'separator'}, {role: 'cut', label: '剪切'}, {role: 'copy', label: '复制'}, {role: 'paste', label: '粘贴'}, {role: 'selectAll', label: '全选'}]},
    {label: '视图', submenu: [{role: 'resetZoom', label: '实际大小'}, {role: 'zoomIn', label: '放大'}, {role: 'zoomOut', label: '缩小'}, {type: 'separator'}, {role: 'togglefullscreen', label: '全屏'}]},
    {label: '帮助', submenu: [
      {label: '使用说明', click: () => void showInstructions()},
      {label: '安装 Chrome 采集插件', click: () => void openExtensionDirectory()},
      {label: '重试 Chrome 插件连接', click: () => void connectExtensionBridge()},
      {label: 'Chrome 插件连接信息', click: () => void dialog.showMessageBox(mainWindow, {type: 'info', title: 'Chrome 插件连接', message: extensionBridge ? '桌面连接服务已启动' : '桌面连接服务尚未启动', detail: extensionBridge ? `插件在本机端口 ${extensionBridge.port} 连接寻客。\n\n首次连接需在桌面确认配对。请仅批准你自行安装的寻客插件。` : '请重新启动寻客后再试。', buttons: ['关闭'], noLink: true})},
      {label: '关于寻客', click: () => void dialog.showMessageBox(mainWindow, {type: 'info', title: '关于寻客', message: `寻客 ${app.getVersion()}`, detail: '本地客户研究工作台\n\n任务与设置保存在本机，数据采集和模型分析访问你配置的服务。\n\nElectron ' + process.versions.electron + '\n数据目录\n' + dataDir, buttons: ['关闭'], noLink: true})},
    ]},
  ]));
}

function installDownloads(desktopSession) {
  desktopSession.on('will-download', (event, item, contents) => {
    const url = item.getURL();
    const fromApplication = mainWindow && !mainWindow.isDestroyed() && contents?.id === mainWindow.webContents.id;
    const localFile = localNavigation(url, service.baseUrl) || url.startsWith(`blob:${service.baseUrl}/`);
    if (!fromApplication || !localFile) {event.preventDefault();return;}
    const filename = downloadName(item.getFilename());
    const isSmokeDownload = expectedDownload?.url === url;
    if (options.smoke && !isSmokeDownload) {event.preventDefault();return;}
    let destination;
    try {
      if (isSmokeDownload) destination = expectedDownload.filePath;
      else {
        const extension = path.extname(filename).slice(1).toLowerCase();
        destination = dialog.showSaveDialogSync(mainWindow, {
          title: '保存导出文件', defaultPath: path.join(app.getPath('documents'), filename), buttonLabel: '保存',
          ...(extension === 'xlsx' ? {filters: [{name: 'Excel 工作簿', extensions: ['xlsx']}]} : extension === 'csv' ? {filters: [{name: 'CSV 文件', extensions: ['csv']}]} : {}),
          properties: ['showOverwriteConfirmation', 'createDirectory'],
        });
      }
      if (!destination) {event.preventDefault();return;}
      item.setSavePath(destination);
    } catch (error) {
      event.preventDefault();
      if (isSmokeDownload) expectedDownload.reject(error);else void showError('无法保存文件', error.message);
      return;
    }
    const pending = isSmokeDownload ? expectedDownload : null;
    item.on('updated', (_event, state) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.setProgressBar(state === 'interrupted' ? -1 : item.getTotalBytes() > 0 ? item.getReceivedBytes() / item.getTotalBytes() : 2);
    });
    item.once('done', (_event, state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(-1);
      if (pending) {
        expectedDownload = undefined;
        if (state === 'completed') pending.resolve(destination);else pending.reject(Error(`桌面下载未完成 (${state})`));
      } else if (state !== 'completed' && state !== 'cancelled') void showError('文件下载中断', '请重新导出并选择可写入的保存目录。');
    });
  });
}

async function downloadForSmoke(url, filePath) {
  if (expectedDownload) throw Error('已有桌面下载验证正在执行');
  await fs.mkdir(path.dirname(filePath), {recursive: true});
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {expectedDownload = undefined;reject(Error('桌面原生下载超时'));}, 15000);
    expectedDownload = {url, filePath, resolve: value => {clearTimeout(timer);resolve(value);}, reject: error => {clearTimeout(timer);reject(error);}};
    mainWindow.webContents.downloadURL(url);
  });
}

async function requestQuit({force = false, exitCode} = {}) {
  if (allowQuit) return;
  if (quitRequest) return quitRequest;
  quitRequest = (async () => {
    const count = service?.activeJobs().length || 0;
    if (count && !force && !options.smoke) {
      const result = await dialog.showMessageBox(mainWindow, {type: 'question', title: '任务尚未完成', message: `仍有 ${count} 个客户研究任务正在执行`, detail: '退出会取消剩余操作，并保留已经采集和分析的结果。下次打开时可查看历史任务。', buttons: ['继续任务', '退出并保留结果'], defaultId: 0, cancelId: 0, noLink: true});
      if (result.response !== 1) return;
    }
    await stopFrameCapture();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle('寻客 · 正在保存并退出');
    await bridgeStarting;
    await extensionBridge?.close();
    await service?.close();
    allowQuit = true;
    if (exitCode !== undefined) app.exit(exitCode);else app.quit();
  })().catch(error => {console.error(error);allowQuit = true;app.exit(1);}).finally(() => {if (!allowQuit) quitRequest = undefined;});
  return quitRequest;
}

async function fatal(error) {
  if (reportingFatal) return;
  reportingFatal = true;
  console.error(error);
  if (options?.smoke) {
    try {await writeSmokeReport(smokeOutput, {ok: false, timestamp: new Date().toISOString(), packaged: app.isPackaged, error: {message: String(error.message || error), stack: error.stack}, userData: app.getPath('userData')});} catch (writeError) {console.error(writeError);}
  } else await showError('寻客遇到错误，即将关闭', error.message || String(error));
  await requestQuit({force: true, exitCode: 1});
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();mainWindow.focus();
}

async function connectExtensionBridge() {
  if (extensionBridge) return extensionBridge;
  if (bridgeStarting) return bridgeStarting;
  bridgeStarting = (async () => {
    try {
      extensionBridge = await startExtensionBridge({
    userDataDir: app.getPath('userData'),
    importPayload: async payload => {
      const response = await service.fetch('/api/jobs/browser', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)});
      return {status: response.status, data: await response.json()};
    },
    approvePair: async ({extensionId, name}) => {
      if (options.smoke) return false;
      const response = await dialog.showMessageBox(mainWindow, {type: 'question', title: 'Chrome 插件请求配对', message: '允许此插件向寻客发送客户数据？', detail: `插件名称\n${String(name || '寻客采集插件').slice(0, 160)}\n\n插件 ID\n${extensionId}\n\n仅批准你自行安装并正在连接的插件。`, buttons: ['取消', '允许配对'], defaultId: 0, cancelId: 0, noLink: true});
      return response.response === 1;
    },
    onImported: jobId => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        void mainWindow.loadURL(service.baseUrl + '/?job=' + encodeURIComponent(jobId)).catch(error => void showError('无法打开已导入的任务', error.message));
        if (!options.smoke) focusMainWindow();
      }
    },
  });
      return extensionBridge;
    } catch (error) {
      if (options.smoke) throw error;
      await showError('Chrome 插件连接服务未启动', error.message + '\n\n桌面工作台仍可使用。请释放本机端口 3211–3220，然后在帮助菜单中重试 Chrome 插件连接。');
    }
  })().finally(() => {bridgeStarting = undefined;});
  return bridgeStarting;
}

async function startDesktop() {
  app.setAppUserModelId('cn.localleadstudio.xunke');
  service = await startLocalService(dataDir);
  const desktopSession = session.fromPartition(`xunke-desktop-${process.pid}`, {cache: false});
  desktopSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  desktopSession.setPermissionCheckHandler(() => false);
  desktopSession.webRequest.onBeforeSendHeaders({urls: [`${service.baseUrl}/*`]}, (details, callback) => callback({requestHeaders: {...details.requestHeaders, 'X-Local-Desktop-Token': service.token}}));
  const portraitRecording = options.recordingPortrait;
  const windowTitle = portraitRecording ? '寻客 · 竖屏录制' : productName;
  mainWindow = new BrowserWindow({
    title: windowTitle, width: portraitRecording ? 486 : 1460, height: portraitRecording ? 864 : 960, minWidth: portraitRecording ? 360 : 1180, minHeight: portraitRecording ? 600 : 760, ...(portraitRecording ? {frame: false, resizable: false, center: true} : {}), show: false,
    backgroundColor: '#f4f7f6', icon: path.join(desktopRoot, 'assets', 'icon.ico'), autoHideMenuBar: portraitRecording,
    webPreferences: {session: desktopSession, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, webSecurity: true, allowRunningInsecureContent: false, backgroundThrottling: false, devTools: !app.isPackaged && !options.smoke},
  });
  mainWindow.webContents.setWindowOpenHandler(({url}) => {void openExternal(url);return {action: 'deny'};});
  const guardNavigation = (event, value) => {
    const url = typeof value === 'string' ? value : value?.url;
    if (localNavigation(url, service.baseUrl)) return;
    event.preventDefault();void openExternal(url);
  };
  mainWindow.webContents.on('will-navigate', guardNavigation);
  mainWindow.webContents.on('will-frame-navigate', guardNavigation);
  mainWindow.webContents.on('will-redirect', guardNavigation);
  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  mainWindow.webContents.on('render-process-gone', (_event, details) => {if (!allowQuit) void fatal(Error(`应用界面进程已退出 (${details.reason})`));});
  mainWindow.webContents.on('did-fail-load', (_event, code, description, _url, mainFrame) => {if (mainFrame && code !== -3 && !allowQuit) void fatal(Error(`界面加载失败 (${code}) ${description}`));});
  mainWindow.on('close', event => {if (!allowQuit) {event.preventDefault();void requestQuit();}});
  mainWindow.on('closed', () => {mainWindow = undefined;});
  mainWindow.once('ready-to-show', () => {if (!options.smoke) mainWindow.show();});
  installDownloads(desktopSession);installMenu();
  if (portraitRecording) {
    mainWindow.setMenuBarVisibility(false);
    mainWindow.on('page-title-updated', event => {
      event.preventDefault();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(windowTitle);
    });
  }
  await mainWindow.loadURL(service.baseUrl);
  if (quitRequest || allowQuit) return;
  if (options.recordingFrameDir) {
    try {stopFrameCapture = await startFrameCapture(mainWindow, options.recordingFrameDir);} catch (error) {console.error('无法启动录制帧捕获', error);}
  }
  await connectExtensionBridge();
  if (options.smoke) {
    try {
      const report = await runDesktopSmoke({app, window: mainWindow, service, dataDir, outputPath: smokeOutput, download: downloadForSmoke, bridge: extensionBridge});
      await writeSmokeReport(smokeOutput, report);
      await requestQuit({force: true, exitCode: 0});
    } catch (error) {await fatal(error);}
  }
}

if (options) {
  if (!app.requestSingleInstanceLock()) app.exit(0);
  else {
    app.on('second-instance', focusMainWindow);
    app.on('activate', focusMainWindow);
    app.on('before-quit', event => {if (!allowQuit) {event.preventDefault();void requestQuit();}});
    app.on('window-all-closed', () => {if (!allowQuit) void requestQuit();});
    process.on('SIGINT', () => void requestQuit({force: true}));
    process.on('SIGTERM', () => void requestQuit({force: true}));
    process.on('uncaughtException', error => void fatal(error));
    process.on('unhandledRejection', error => void fatal(error instanceof Error ? error : Error(String(error))));
    app.whenReady().then(startDesktop).catch(fatal);
  }
}
