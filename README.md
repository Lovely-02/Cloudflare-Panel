# ☁️ Cloudflare-Panel ✨

Cloudflare-Panel 是非官方的自托管 Cloudflare 管理面板，支持 IPv4 DDNS、DNS 记录、Cloudflare Tunnel、私有网络路由和自定义主机名。

- 🐾 **DNS 与 Tunnel** · 管理 DNS 记录，创建或删除隧道，获取连接器命令并编辑源站配置。
- 🌐 **多个域名一起同步** · 自动识别 Cloudflare Zone，按需创建 A 记录。公网 IP 变化时更新记录，保留原有 TTL 和代理设置。
- 🎨 **自带管理面板** · 支持深浅主题，保存配置后即时生效。面板内嵌在可执行文件里，运行发布版只需一个二进制。
- 🔐 **凭据妥善保存** · 管理员密钥以哈希形式保存，Cloudflare API Token 加密保存。
- 🍡 **IPv4 检测有备用来源** · 首选服务失败时，按配置顺序尝试备用地址。

## 🚀 安装部署

### 🐳 Docker Compose（Linux）

下载 [docker-compose.yml](docker-compose.yml)，在文件所在目录运行：

```sh
docker compose pull
docker compose up -d
```

配置和加密密钥保存在 `./data`。

### 🎁 发布包

从 [GitHub Releases](https://github.com/Lovely-02/Cloudflare-Panel/releases) 下载对应系统的发布包，解压后在终端运行：

```sh
./cloudflare-panel
```

Windows 将命令中的 `./cloudflare-panel` 换成 `.\cloudflare-panel.exe`。

### 🛠️ 从源码运行

安装 Rust 1.99 和 Node.js 24，在仓库目录运行：

```sh
cargo run --locked --release
```

🌸 首次启动时，服务会自动生成随机初始化管理员密钥，并在服务日志中记录一次。Docker 部署可在容器日志中查看。打开 <http://127.0.0.1:9876>，用初始化密钥登录，设置新密钥后即可进入面板。更换后，初始化密钥立即失效。

登录后按 `Ctrl + K`（macOS 用 `⌘ + K`）可搜索页面和常用操作。DNS 记录每页显示 50 条，翻页会保留选择。批量操作前可在列表上方核对已选数量。

### 开发与验证

前端页面在 `web/src/pages`，通用组件、状态逻辑和样式分别在 `components`、`hooks` 和 `styles`。后端从 `src/main.rs` 启动，路由在 `server.rs`，会话和配置接口分别在 `session_api.rs`、`settings_api.rs`，同步调度和历史存储分别在 `sync_service.rs`、`history.rs`。

在仓库根目录运行 `cargo build` 即可构建整个项目，发布版使用 `cargo build --locked --release`。首次构建或前端源码、图标、构建配置、依赖清单发生变化时，Cargo 会自动构建前端并将其嵌入可执行文件。构建前端时，如果依赖尚未安装或清单有更新，会先运行 `npm ci`。前端产物保存在 Cargo 的构建目录中，与手动构建的 `web/dist` 相互独立。

构建后可在仓库根目录运行以下检查。

```sh
npm --prefix web test
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

## 🗝️ Cloudflare API Token 权限

到 [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) 创建自定义 Token。DDNS 和 DNS 管理需要前两项，其余权限按功能添加。

| 功能                                     | 范围    | 权限                 | 级别 |
| ---------------------------------------- | ------- | -------------------- | ---- |
| 识别域名所属 Zone                        | Zone    | Zone                 | Read |
| DDNS 和 DNS 记录管理                     | Zone    | DNS                  | Edit |
| Tunnel、连接器、公开主机名和私有网络路由 | Account | Cloudflare Tunnel    | Edit |
| Cloudflare for SaaS 自定义主机名         | Zone    | SSL and Certificates | Edit |

将 Zone 权限限定到目标域名所属的 Zone，使用 Tunnel 时将 Account 权限限定到该 Zone 所属账户。[Cloudflare 权限参考](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)

🌱 登录面板后，在「概览」点击「开始配置」，粘贴 Token 并填写同一 Zone 下要同步的域名。

## DDNS 同步历史与通知

「概览」显示最近 10 次同步。「DDNS 同步」可以查看最近 200 次，并按域名和结果筛选。

服务启动时会在配置文件旁自动创建 SQLite 数据库 `data.db`。Docker Compose 下对应宿主机的 `./data/data.db`。数据库保存登录会话、最近 200 次 DDNS 同步及告警状态，以及应用日志。

登录后，同一浏览器可在 30 天有效期内关闭并重新打开面板，无需再次输入密钥。会话可跨服务重启使用，退出登录或更换管理员密钥后失效。应用日志仍会输出到终端，初始化管理员密钥仅显示在终端。

如需接收通知，打开「服务设置 → 同步通知」，填写支持通用 JSON 的 HTTPS Webhook 地址和失败阈值，然后保存。移除地址并保存即可关闭，配置即时生效。也可以在 `config.toml` 中设置以下字段，手动修改文件后重启服务。

```toml
webhook_url = "https://example.com/ddns-webhook"
webhook_failure_threshold = 3
```

公网 IP 检测失败或任一域名同步失败时，本轮计为失败。连续失败达到阈值后发送 `failure`，所有域名恢复同步后发送 `recovery`。请求以 HTTP POST 发送 JSON，包含 `event`、`checked_at`（Unix 秒）、`ipv4`、`ip_detection_failed` 和 `failed_domains`。发送失败后，下一次同步若仍符合通知条件会重试。

同步域名、Zone ID、Cloudflare Token、同步间隔、备用公网 IP 来源、监听地址、端口和受信代理都可以在「服务设置」中修改。管理员密钥在「安全」页更换。
