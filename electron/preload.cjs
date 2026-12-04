const { contextBridge, ipcRenderer } = require('electron');

function streamRequestId() {
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

contextBridge.exposeInMainWorld('desktopPet', {
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
  createBackup: (state) => ipcRenderer.invoke('state:backup-now', state),
  getBackupStatus: () => ipcRenderer.invoke('state:backup-status'),
  exportBackup: (state) => ipcRenderer.invoke('state:backup-export', state),
  importBackup: () => ipcRenderer.invoke('state:backup-import'),
  restoreLatestBackup: () => ipcRenderer.invoke('state:backup-restore-latest'),
  loadWidgetTodos: () => ipcRenderer.invoke('todo-widget:load'),
  mutateWidgetTodos: (action) => ipcRenderer.invoke('todo-widget:mutate', action),
  showTodoWidget: () => ipcRenderer.invoke('todo-widget:show'),
  hideTodoWidget: () => ipcRenderer.invoke('todo-widget:hide'),
  toggleTodoWidget: () => ipcRenderer.invoke('todo-widget:toggle'),
  publishTodos: (todos) => ipcRenderer.invoke('todos:publish', todos),
  onTodosChanged: (callback) => {
    const listener = (_event, todos) => callback(todos);
    ipcRenderer.on('todo-widget:todos', listener);
    return () => ipcRenderer.removeListener('todo-widget:todos', listener);
  },
  loadLore: () => ipcRenderer.invoke('lore:load'),
  loadCharacterArchive: () => ipcRenderer.invoke('archive:load'),
  getServiceStatus: () => ipcRenderer.invoke('service:status'),
  activateService: (code) => ipcRenderer.invoke('service:activate', code),
  getServiceUsage: () => ipcRenderer.invoke('service:usage'),
  openCharacterWorkshop: () => ipcRenderer.invoke('character-workshop:open'),
  closeCharacterWorkshop: () => ipcRenderer.invoke('character-workshop:close'),
  createCustomCharacter: (payload) => ipcRenderer.invoke('character-workshop:create', payload),
  onCharacterCreated: (callback) => {
    const listener = (_event, character) => callback(character);
    ipcRenderer.on('character-workshop:created', listener);
    return () => ipcRenderer.removeListener('character-workshop:created', listener);
  },
  chat: (request) => ipcRenderer.invoke('chat:complete', request),
  streamChat: (request, onChunk) => {
    const requestId = streamRequestId();
    const channel = `chat:stream:${requestId}`;
    const listener = (_event, payload) => {
      if (payload?.type === 'delta' && typeof payload.text === 'string') onChunk(payload.text);
    };
    ipcRenderer.on(channel, listener);
    return ipcRenderer.invoke('chat:stream', { ...request, requestId }).finally(() => ipcRenderer.removeListener(channel, listener));
  },
  executeAction: (action) => ipcRenderer.invoke('desktop:execute', action),
  setModelConfig: (config) => ipcRenderer.invoke('model:save', config),
  getModelStatus: () => ipcRenderer.invoke('model:status'),
  startActivityMonitor: () => ipcRenderer.invoke('activity-monitor:start'),
  getActivityMonitorStatus: () => ipcRenderer.invoke('activity-monitor:status'),
  setCardOpen: (open) => ipcRenderer.invoke('window:card-open', open),
  setClickThrough: (ignore) => ipcRenderer.send('window:set-click-through', Boolean(ignore)),
  moveWindowBy: (x, y) => ipcRenderer.send('window:move-by', { x, y }),
  finishWindowMove: () => ipcRenderer.invoke('window:finish-move'),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  quit: () => ipcRenderer.invoke('window:quit'),
  onPowerState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('power:state', listener);
    return () => ipcRenderer.removeListener('power:state', listener);
  },
  onActivitySample: (callback) => {
    const listener = (_event, sample) => callback(sample);
    ipcRenderer.on('activity-monitor:sample', listener);
    return () => ipcRenderer.removeListener('activity-monitor:sample', listener);
  }
});
