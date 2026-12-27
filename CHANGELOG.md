# Changelog

## [0.2.4](https://github.com/Lovely-02/Cloudflare-Panel/compare/v0.2.3...v0.2.4) (2026-12-27)


### 🏗️ 构建/打包

* 使用 Cargo 自动构建并嵌入前端资源 ([a5c6836](https://github.com/Lovely-02/Cloudflare-Panel/commit/a5c6836220672eace5a697a756eabe023e4cbbc0))


### 🤖 CI/CD 配置

* 各平台构建产物直接上传至 GitHub Release，移除 Artifact 中转 ([96e04ae](https://github.com/Lovely-02/Cloudflare-Panel/commit/96e04ae3ba5c53b82dd198e043cd41a9b1c53803))

## [0.2.3](https://github.com/Lovely-02/Cloudflare-Panel/compare/v0.2.2...v0.2.3) (2026-12-12)


### 🐛 Bug 修复

* 完善浏览器会话恢复与退出 ([7539f1e](https://github.com/Lovely-02/Cloudflare-Panel/commit/7539f1e667ed807e283da6098e831c1d043173ca))
* 显示 DDNS 记录的实际解析地址与配置 ([9d98f84](https://github.com/Lovely-02/Cloudflare-Panel/commit/9d98f84ab4896a842dc4b13814a420c8e1a6576a))


### ⚡ 性能优化

* 重构管理面板并优化页面加载和同步历史写入 ([5ad8b5b](https://github.com/Lovely-02/Cloudflare-Panel/commit/5ad8b5bf437b83ba1f3d28923d83802ce7a9ce3e))

## [0.2.2](https://github.com/Lovely-02/Cloudflare-Panel/compare/v0.2.1...v0.2.2) (2026-12-05)


### 🐛 Bug 修复

* 仅下载发布归档 ([03845c1](https://github.com/Lovely-02/Cloudflare-Panel/commit/03845c1c533f985b8758249793168e5e0f3e3796))
* 保存隧道路由时自动创建 DNS 记录 ([9df9760](https://github.com/Lovely-02/Cloudflare-Panel/commit/9df9760c55ede54d01312fa8f75e4b90eaabc2e6))

## [0.2.1](https://github.com/Lovely-02/Cloudflare-Panel/compare/v0.2.0...v0.2.1) (2026-12-04)


### 🐛 Bug 修复

* 持久化 30 天登录会话 ([3c55f69](https://github.com/Lovely-02/Cloudflare-Panel/commit/3c55f69c0d572ba0612af4c5d8cb162908623641))


### ⚡ 性能优化

* 加速 Docker 多架构镜像构建 ([62eda47](https://github.com/Lovely-02/Cloudflare-Panel/commit/62eda47d5c0947767ec9eba687af47cbf74423b0))

## [0.2.0](https://github.com/Lovely-02/Cloudflare-Panel/compare/v0.1.0...v0.2.0) (2026-12-03)


### ✨ 新功能

* 使用 SQLite 持久化登录会话、同步记录和日志 ([3f28ab1](https://github.com/Lovely-02/Cloudflare-Panel/commit/3f28ab1487c4759cfc13e9d6ebafc6a18cf29bdb))
* 新增同步历史和通知并完善 Web 配置 ([12d423e](https://github.com/Lovely-02/Cloudflare-Panel/commit/12d423e3fd072b1a082dd9cacfa70d7bae7649ca))
* 添加运行日志与连接诊断 ([1c42a43](https://github.com/Lovely-02/Cloudflare-Panel/commit/1c42a43d6badd3799cdf626e48ec3e19214fd04e))


### 🐛 Bug 修复

* 刷新页面时恢复登录会话 ([f2b2766](https://github.com/Lovely-02/Cloudflare-Panel/commit/f2b27663dbed4712f5709554415151795046e9a4))
* 更新 Docker 镜像名称 ([ac8e82a](https://github.com/Lovely-02/Cloudflare-Panel/commit/ac8e82a43a89819e8157b9997085d21ceeed74e7))
* 自动初始化管理员密钥并强制首次换密 ([3951937](https://github.com/Lovely-02/Cloudflare-Panel/commit/395193765bc4f62f55f7f4fe5eed636b5bacd6ce))


### ⚡ 性能优化

* 优化ui ([62ae12a](https://github.com/Lovely-02/Cloudflare-Panel/commit/62ae12afd0619740137675b024f2c8a38f1902b7))
* 网站图标 ([f6771c5](https://github.com/Lovely-02/Cloudflare-Panel/commit/f6771c5a0f5461da6ea36fcf5c46a120e978996e))

## [0.1.0](https://github.com/Lovely-02/ddns-rs/compare/v0.0.3...v0.1.0) (2026-12-02)


### ✨ 新功能

* 扩展 Cloudflare 管理面板 ([0267897](https://github.com/Lovely-02/ddns-rs/commit/026789753ae37d399cf80491c64ee004b9f6719a))


### 🐛 Bug 修复

* 修复管理员密钥泄露和全局登录冷却 ([7ba0fdd](https://github.com/Lovely-02/ddns-rs/commit/7ba0fdd6767c0a5ad9a896299d6a71fb54d9165c))


### ♻️ 重构

* 重构ui ([bb6c14e](https://github.com/Lovely-02/ddns-rs/commit/bb6c14e769efd6a829d0495969c69f7457bdc81f))

## [0.0.3](https://github.com/Lovely-02/ddns-rs/compare/v0.0.2...v0.0.3) (2026-11-29)


### ⚡ 性能优化

* 使用 Alpine 和 musl 静态编译缩小镜像 ([0c53886](https://github.com/Lovely-02/ddns-rs/commit/0c538868359b3febbc69b62a2735b916a7b5c14c))

## [0.0.2](https://github.com/Lovely-02/ddns-rs/compare/v0.0.1...v0.0.2) (2026-11-29)


### 🐛 Bug 修复

* 修复GitHub构建流 ([e2a286b](https://github.com/Lovely-02/ddns-rs/commit/e2a286bdb37ef356b2fb3c5c68cd6fb633a1c6de))
