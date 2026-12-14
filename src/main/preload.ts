import { contextBridge, ipcRenderer } from 'electron';
import type { AegisBridge } from '@shared/ipc-types';

const api: AegisBridge = {
  auth: {
    getCurrent: () => ipcRenderer.invoke('auth:getCurrent'),
    login: (username, password) => ipcRenderer.invoke('auth:login', username, password),
    switchUser: (userId) => ipcRenderer.invoke('auth:switchUser', userId),
    listSwitchableUsers: () => ipcRenderer.invoke('auth:listSwitchableUsers'),
  },
  profiles: {
    list: (groupId) => ipcRenderer.invoke('profiles:list', groupId),
    get: (id, includeSecrets) => ipcRenderer.invoke('profiles:get', id, includeSecrets),
    create: (input) => ipcRenderer.invoke('profiles:create', input),
    batchCreate: (input) => ipcRenderer.invoke('profiles:batchCreate', input),
    update: (id, patch) => ipcRenderer.invoke('profiles:update', id, patch),
    clone: (id) => ipcRenderer.invoke('profiles:clone', id),
    delete: (ids) => ipcRenderer.invoke('profiles:delete', ids),
    moveGroup: (ids, groupId) => ipcRenderer.invoke('profiles:moveGroup', ids, groupId),
    exportEncrypted: (ids, passphrase) => ipcRenderer.invoke('profiles:exportEncrypted', ids, passphrase),
    importEncrypted: (bundleText, passphrase, targetGroupId) =>
      ipcRenderer.invoke('profiles:importEncrypted', bundleText, passphrase, targetGroupId),
  },
  browser: {
    listRunning: () => ipcRenderer.invoke('browser:listRunning'),
    launch: (profileId, options) => ipcRenderer.invoke('browser:launch', profileId, options),
    stop: (profileId) => ipcRenderer.invoke('browser:stop', profileId),
    launchBatch: (profileIds) => ipcRenderer.invoke('browser:launchBatch', profileIds),
    stopBatch: (profileIds) => ipcRenderer.invoke('browser:stopBatch', profileIds),
    onStatusChanged: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, sessions: Parameters<typeof callback>[0]) => {
        callback(sessions);
      };
      ipcRenderer.on('browser:status-changed', listener);
      return () => {
        ipcRenderer.removeListener('browser:status-changed', listener);
      };
    },
  },
  groups: {
    list: () => ipcRenderer.invoke('groups:list'),
    create: (input) => ipcRenderer.invoke('groups:create', input),
    update: (id, input) => ipcRenderer.invoke('groups:update', id, input),
    delete: (id) => ipcRenderer.invoke('groups:delete', id),
  },
  proxies: {
    list: () => ipcRenderer.invoke('proxies:list'),
    create: (input) => ipcRenderer.invoke('proxies:create', input),
    batchImport: (rawLines, defaultProtocol) => ipcRenderer.invoke('proxies:batchImport', rawLines, defaultProtocol),
    update: (id, patch) => ipcRenderer.invoke('proxies:update', id, patch),
    delete: (id) => ipcRenderer.invoke('proxies:delete', id),
    check: (proxyOrId) => ipcRenderer.invoke('proxies:check', proxyOrId),
  },
  extensions: {
    list: () => ipcRenderer.invoke('extensions:list'),
    addFromDirectory: (dirPath) => ipcRenderer.invoke('extensions:addFromDirectory', dirPath),
    toggleGlobal: (id, enabledForAll) => ipcRenderer.invoke('extensions:toggleGlobal', id, enabledForAll),
    delete: (id) => ipcRenderer.invoke('extensions:delete', id),
  },
  kernels: {
    list: () => ipcRenderer.invoke('kernels:list'),
    rescan: () => ipcRenderer.invoke('kernels:rescan'),
    registerCustom: (input) => ipcRenderer.invoke('kernels:registerCustom', input),
    setDefault: (id) => ipcRenderer.invoke('kernels:setDefault', id),
    delete: (id) => ipcRenderer.invoke('kernels:delete', id),
  },
  team: {
    listUsers: () => ipcRenderer.invoke('team:listUsers'),
    createUser: (input) => ipcRenderer.invoke('team:createUser', input),
    updateUserAccess: (userId, input) => ipcRenderer.invoke('team:updateUserAccess', userId, input),
  },
  audit: {
    list: (limit) => ipcRenderer.invoke('audit:list', limit),
  },
  api: {
    listKeys: () => ipcRenderer.invoke('api:listKeys'),
    createKey: (name) => ipcRenderer.invoke('api:createKey', name),
    revokeKey: (id) => ipcRenderer.invoke('api:revokeKey', id),
    getStatus: () => ipcRenderer.invoke('api:getStatus'),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
  },
  system: {
    selectDirectory: (title) => ipcRenderer.invoke('system:selectDirectory', title),
    selectFile: (title) => ipcRenderer.invoke('system:selectFile', title),
    openExternal: (url) => ipcRenderer.invoke('system:openExternal', url),
  },
};

contextBridge.exposeInMainWorld('aegis', api);
