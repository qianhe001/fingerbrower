# AegisBrowser Enterprise 架构设计

## 1. 分层架构

```text
+-------------------------------------------------------------------+
| Electron Renderer (React 19 + TypeScript + Tailwind CSS v4)       |
|  - Profiles / Proxies / Groups / Extensions / Kernels / RBAC / API|
+---------------------------------+---------------------------------+
                                  | contextBridge (window.aegis)
+---------------------------------v---------------------------------+
| Electron Main Process / Standalone Enterprise Server              |
|  - IPC Handlers + RBAC Guard (assertPermission + groupIds scope)  |
|  - Local REST API (127.0.0.1:50325, AdsPower-compatible)          |
|  - Built-in Diagnostic Server (/fingerprint-check)                |
|  - EnterpriseRepository (AES-256-GCM CryptoService + AuditLog)    |
|  - IDatabase (SqliteWasmDriver <-> PostgresDriver)                |
+----------------+--------------------------------+-----------------+
                 |                                |
+----------------v----------------+  +------------v-----------------+
| LocalProxyBridge (Per-Profile)  |  | BrowserLauncher + CdpSession   |
|  - 127.0.0.1:<ephemeral>        |  |  - Isolated user-data-dir    |
|  - HTTP/HTTPS Basic Auth        |  |  - Target.setAutoAttach      |
|  - RFC 1928/1929 SOCKS5 Client  |  |    (waitForDebuggerOnStart)  |
|  - Remote DNS (ATYP 0x03)       |  |  - Native Emulation.* + JS   |
+---------------------------------+  +------------------------------+
```

## 2. 环境隔离边界

| 隔离层级 | 实现机制 |
| :--- | :--- |
| **进程与内存隔离** | 每个环境独立 `spawn(kernelExecutable)` 子进程与独立 `--remote-debugging-port` |
| **存储与状态隔离** | 独立 `<dataDir>/profiles/<id>/user-data`、`cache/`、`downloads/`，Cookie/IndexedDB/localStorage 物理隔离 |
| **网络与 DNS 隔离** | 独立 `LocalProxyBridge` 实例，启用 `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`，SOCKS5 采用域名隧道透传 |
| **首帧竞态消除** | CDP 开启 `Target.setAutoAttach({ autoAttach: true, waitForDebuggerOnStart: true, flatten: true })`，任何页面与 iframe 在脚本执行前先完成原生 Emulation 覆盖与注入 |

## 3. 安全加密模型

- **静态凭证加密**：代理密码、`inlineProxy`、Cookie Vault 使用 AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`) 加密落盘，主密钥由环境变量 `AEGIS_MASTER_KEY` 或 `<dataDir>/master.key`（桌面端支持 Windows DPAPI `safeStorage` 封装）提供。
- **成员口令**：使用 `crypto.scryptSync` + 16 字节随机盐 + `crypto.timingSafeEqual` 校验。
- **导出包加密**：`CryptoService.encryptBundle` 基于用户口令派生 256 位密钥进行 AES-256-GCM 认证加密。
