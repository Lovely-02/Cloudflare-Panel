# Cloudflare-Panel

Cloudflare-Panel 是一个非官方的自托管 Cloudflare 管理面板。它内置 DDNS、DNS 记录和 Tunnel 管理，并提供当前 Zone 与所属账户的 Cloudflare JSON API 控制台。

- **DNS 与 Tunnel**：查看和管理 DNS 记录，创建和删除隧道，获取连接器命令并编辑源站配置。
- 🌐 **多个域名一起同步** · 自动识别 Cloudflare Zone。缺少 A 记录时自动创建，IP 变化时更新已有记录，并保留原有 TTL 和代理设置。
- 🎨 **自带管理面板** · 支持深浅主题，保存配置后即时生效。面板内嵌在可执行文件中，运行发布版只需要一个二进制。
- 🔐 **凭据妥善保存** · 管理员密钥只保存哈希，Cloudflare API Token 加密保存。
- 🍡 **IPv4 检测有备用来源** · 首选服务失败时，按配置顺序尝试备用地址。

## 🚀 安装 Cloudflare-Panel

在要更新公网 IPv4 的设备上安装Cloudflare-Panel，并在启动服务前完成 [首次启动](#-首次启动) 的密钥初始化。

### 🐳 Docker Compose（Linux）

从 GitHub 下载 [docker-compose.yml](docker-compose.yml)，在文件所在目录运行：

```sh
docker compose pull
```

Compose 会拉取 `ghcr.io/lovely-02/cloudflare-panel:latest`，使用主机网络，并把配置和加密密钥保存在 Compose 文件旁边的 `./data` 目录中。目录不存在时，Compose 会自动创建。镜像支持 Linux amd64 和 arm64。

### 📦 使用发布包

到 [GitHub Releases](https://github.com/Lovely-02/ddns-rs/releases) 下载对应系统的压缩包。更名前的历史发布包使用旧命令 `ddns-rs`。解压后，在有写权限的目录完成密钥初始化，然后运行 `./cloudflare-panel`，Windows 上运行 `.\cloudflare-panel.exe`。工作流提供 Windows x86_64、Linux x86_64 和 macOS Apple Silicon 构建。

### 🛠️ 从源码运行

准备 Rust 1.99 和 Node.js 24，在仓库目录运行：

```sh
npm --prefix web ci
npm --prefix web run build
# 仅首次部署时初始化管理员密钥
cargo run --locked --release -- set-admin
cargo run --locked --release
```

## 🌱 首次启动

1. 先在交互式终端运行 `./cloudflare-panel set-admin`（Windows 用 `.\cloudflare-panel.exe set-admin`），保存终端显示的 **管理员密钥**，再启动服务。Compose 部署先运行 `docker compose run --rm ddns-rs set-admin /config/config.toml /config/cloudflare.key`，再运行 `docker compose up -d`。如果旧版本曾将当前密钥写入服务日志，请按下方步骤重置。
2. 在运行Cloudflare-Panel的机器上打开 <http://127.0.0.1:9876>，用管理员密钥登录。
3. 在 Cloudflare 创建 API Token，给目标 Zone 授予 **Zone 读取**和 **DNS 编辑**权限。
4. 打开面板的「服务配置」，填入 API Token 和同一 Zone 下的域名，例如 `home.example.com` 和 `nas.example.com`。保存后，Cloudflare-Panel会自动查询 Zone ID 并开始同步。

## 🍵 配置小抄

- ⚙️ **同步设置** · 面板可以调整域名、Token、同步间隔和备用 IP 来源。默认每 300 秒同步一次，手动与定时同步共用 30 秒冷却。
- 🗝️ **找回管理员访问** · 本机部署时，在原启动目录用 `./cloudflare-panel set-admin` 重置密钥，再重启服务。Compose 部署时，运行 `docker compose run --rm ddns-rs set-admin /config/config.toml /config/cloudflare.key`，再执行 `docker compose restart ddns-rs`。启动和凭据命令均支持传入配置路径与加密密钥路径。自定义目录需要预先创建，配置文件与密钥请分别备份。
- 🏡 **反向代理** · 默认只监听本机。可在同主机用 Nginx 转发到 `127.0.0.1:9876`，并保留 `Authorization` 请求头。面板应部署在独立域名的根路径。若监听非回环地址，在 `trusted_proxies` 中填写允许连接的代理 IP 或 CIDR。要启用按客户端 IP 的登录冷却，请在 `trusted_proxies` 中明确列出代理地址（同机 Nginx 通常是 `127.0.0.1`），并让代理覆盖客户端发来的 `X-Real-IP`，例如 `proxy_set_header X-Real-IP $remote_addr;`。仅将实际代理加入列表。没有可信客户端地址时，服务仍限制同时进行的凭据校验。
- 🌙 **CGNAT** · Cloudflare-Panel会同步检测到的公网出口 IPv4。运营商使用 CGNAT 时，从公网访问内网服务还需要单独配置入站方案。

更多字段见 [配置示例](config.example.toml)。
