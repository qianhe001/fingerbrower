# AegisBrowser Enterprise — 企业级多环境指纹隔离浏览器

> **完全开源 · 无任何限制**：本项目 100% 开源（MIT License），不限浏览器环境数量、不限多开并发数、不限团队成员与分组数、不限 Local API 调用次数，无联网授权校验与付费墙，支持自由二次开发、私有化部署及商业使用。

AegisBrowser Enterprise 是一款参考 AdsPower 企业版架构设计的跨平台指纹隔离浏览器控制台与内核调度引擎，面向跨境电商矩阵、海外社媒投放、自动化 RPA 与多账号安全合规团队。

## 核心能力

1. **真实进程级与存储隔离**
   - 每个浏览器环境独占 `--user-data-dir`、`--disk-cache-dir`、`downloads/`、Cookie 存储、`localStorage`、`IndexedDB`、Service Worker 与 Chromium `Preferences`。
   - 浏览器关闭时自动回收最新 Cookie 并经 **AES-256-GCM** 加密存入本地 Cookie Vault。

2. **22+ 维度指纹伪装与一致性审计引擎**
   - **反检测与隐身**：`navigator.webdriver` 原型链抹除、`window.chrome` 完整性补全、`Function.prototype.toString` 原生特征伪装、Iframe 穿透保护。
   - **网络与定位**：时区（IANA + 偏移）、语言（`navigator.languages` + HTTP `Accept-Language` + `Emulation.setLocaleOverride`）、Geolocation 经纬度与权限、WebRTC（禁用 / 替换公私网 IP / 底层 `disable_non_proxied_udp`）、本地端口扫描防护。
   - **硬件与图形**：Canvas 2D（确定性噪音 / 阻断）、WebGL 1/2（Unmasked Vendor/Renderer + `readPixels`/画布图像噪音）、WebGPU Adapter、AudioContext / OfflineAudioContext、ClientRects、字体白名单与 `measureText` 防护、CPU 核心数、内存、TouchPoints、MediaDevices、SpeechSynthesis、Battery、NetworkInformation、设备名与 MAC 地址。
   - **实时一致性风控评分**：创建和编辑环境时实时检测 OS/GPU/UA/ClientHints/WebRTC/代理 GeoIP 是否冲突并给出 0–100 分评分与修复建议。

3. **企业代理桥接引擎 (HTTP / HTTPS / SOCKS5)**
   - 每个运行中的环境在 `127.0.0.1:<ephemeral>` 启动独立 `LocalProxyBridge`，完美解决 Chromium 原生命令行不支持 SOCKS5 用户名/密码鉴权的痛点。
   - SOCKS5 使用 `ATYP=0x03` 域名远端解析 + `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`，杜绝本地 DNS 泄漏。
   - 支持一键测速、出口 IP 与 GeoIP 识别，并自动将时区/语言/坐标同步至环境指纹。

4. **企业级团队协作、RBAC 与安全审计**
   - 5 级角色权限（`owner` / `admin` / `manager` / `operator` / `viewer`）+ 部门分组级数据隔离。
   - 所有环境启停、代理变动、敏感导出与 RBAC 越权拦截均写入不可抵赖的 `audit_logs` 审计表。
   - 支持 **AES-256-GCM 加密环境包** 导出与团队导入分享。
   - 嵌入式 SQLite WASM（零 C++ 编译依赖）开箱即用，支持通过 `DB_DRIVER=postgres` 切换至企业 PostgreSQL。

5. **兼容 AdsPower 的 Local REST API**
   - 默认监听 `127.0.0.1:50325`，提供 `/api/v1/browser/start`、`/api/v1/browser/stop`、`/api/v1/browser/active`、`/api/v1/user/*`、`/api/v1/group/*`、`/api/v1/proxy/*`，可直接对接 Playwright / Puppeteer / Selenium。

## 快速开始

```bash
# 安装依赖
npm install

# 运行类型检查与全量自动化测试（含真实 Chrome 无头双开隔离验证）
npm run typecheck
npm test

# 构建主进程、预加载脚本与前端资源
npm run build

# 启动桌面端
npm start

# 或启动无界面纯后端 Local API 服务
npm run api-server
```

## 演示账号（默认内置）

- `admin` / `admin123`（`owner` 超级管理员）
- `operator` / `operator123`（`operator` 运营专员，仅可查看与启停默认分组环境）
- `auditor` / `auditor123`（`viewer` 安全审计员，只读权限）

## 下载使用

可直接前往 [GitHub Releases](https://github.com/qianhe001/fingerbrower/releases) 下载打包好的 Windows x64 客户端：
- `AegisBrowser-Enterprise-1.0.0-Setup.exe`：标准安装包（支持自定义目录与快捷方式）
- `AegisBrowser-Enterprise-1.0.0-Portable.exe`：单文件便携版（免安装双击运行）

## 开源协议 (License)

本项目基于 [MIT License](./LICENSE) **完全开源，无任何功能、数量或商业使用限制**，可自由使用、修改、分发与私有化部署。
