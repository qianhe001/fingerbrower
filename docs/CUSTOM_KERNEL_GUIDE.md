# 自定义 C++ Chromium 指纹内核挂载指南

## 1. 为什么企业级场景需要区分「CDP + JS 注入层」与「C++ 补丁内核层」？

AegisBrowser 默认通过 **CDP 原生协议 (`Emulation.*` / `Network.*`) + `Preferences` 预设 + 原型链 Stealth 注入 + 本地代理桥接** 即可完美驱动标准 Chrome / Edge / Chromium，覆盖 22+ 项常规浏览器指纹与 WebRTC/DNS 防泄漏。

但在部分极端风控场景（如 Cloudflare / Akamai / PerimeterX 深度检测），以下特征位于 Chromium C++ 网络栈或图形底层，无法仅靠 JavaScript 改写：

| 特征维度 | CDP/JS 层可覆盖程度 | C++ 编译补丁内核可覆盖程度 |
| :--- | :--- | :--- |
| **TLS 指纹 (JA3 / JA4)** | 无法改写 BoringSSL ClientHello 套件顺序与扩展 | 可通过修改 BoringSSL / `ssl_client_socket_impl.cc` 定制随机或目标平台 TLS 指纹 |
| **HTTP/2 SETTINGS & 帧指纹** | 仅可修改部分 HTTP Header | 可在 `net/spdy/` 中对齐目标 OS/浏览器版本的窗口大小与 PRIORITY 帧 |
| **Canvas / WebGL 底层渲染** | JS `toDataURL`/`getImageData`/`readPixels` 确定性扰动 | 可直接在 Skia (`SkCanvas`) 与 ANGLE 中植入 C++ 级硬件噪声，无任何 JS Hook 痕迹 |
| **原生 `--load-extension` 支持** | 正式版 Google Chrome 137+ 已移除 `--load-extension` | 自编译 Chromium / Chrome-for-Testing 完整保留扩展加载能力 |

## 2. 如何在 AegisBrowser 中接入自定义 C++ 内核？

AegisBrowser 的 `KernelManager` 原生支持无缝挂载任何自定义编译的 Chromium 二进制（例如开源的 `fingerprint-chromium` 或企业自研补丁内核）：

1. 将编译好的内核目录放置到本地路径（如 `C:\kernels\aegis-chromium-136\chrome.exe`）。
2. 打开左侧菜单 **「内核管理」** -> **「挂载自定义 C++ 指纹内核」**。
3. 填写内核名称、版本号、可执行文件路径以及内核支持的 CLI 参数模板（例如 `--fingerprint=123456 --fingerprint-platform=windows`）。
4. 将其设为**默认内核**或在单个环境的「基础配置 -> 浏览器内核」中选中，启动时 `BrowserLauncher` 将自动通过该内核启动隔离进程并叠加代理桥接与 CDP 自动化能力。
