# ☁️ ddns-rs · 云团

> 公网 IP 又偷偷变了？让云团帮你的域名跟上它 ฅ(˶ᵔ ᵕ ᵔ˶)ฅ

云团是一个用 Rust 写的小小 DDNS 服务。它会检测家里或服务器的公网 IPv4，并把同一个 Cloudflare Zone 下的多个域名同步到当前地址。打开内置的 React 面板，就能配置域名、看同步状态，或手动点一下「立即同步」。

- 🌐 **多个域名一起同步** · 自动识别 Cloudflare Zone。缺少 A 记录时自动创建，IP 变化时更新已有记录，并保留原有 TTL 和代理设置。
- 🎨 **自带管理面板** · 支持深浅主题，保存配置后即时生效。面板内嵌在可执行文件中，运行发布版只需要一个二进制。
- 🔐 **凭据妥善保存** · 管理员密钥只保存哈希，Cloudflare API Token 加密保存。
- 🍡 **IPv4 检测有备用来源** · 首选服务失败时，按配置顺序尝试备用地址。

## 🚀 把云团带回家

在要更新公网 IPv4 的设备上运行云团，然后按 [首次启动](#-首次启动) 完成配置。

### 🐳 Docker Compose（Linux）

从 GitHub 下载 [docker-compose.yml](docker-compose.yml)，在文件所在目录运行：

```sh
docker compose up --pull always -d
```

Compose 会拉取 `ghcr.io/lovely-02/ddns-rs:latest`，使用主机网络，并把配置和加密密钥保存在 Compose 文件旁边的 `./data` 目录中。目录不存在时，Compose 会自动创建。镜像支持 Linux amd64 和 arm64。启动后，用 `docker compose logs ddns-rs` 查看首次生成的管理员密钥。

### 📦 使用发布包

到 [GitHub Releases](https://github.com/Lovely-02/ddns-rs/releases) 下载对应系统的压缩包。解压后，在有写权限的目录运行 `./ddns-rs`，Windows 上运行 `.\ddns-rs.exe`。工作流提供 Windows x86_64、Linux x86_64 和 macOS Apple Silicon 构建。

### 🛠️ 从源码运行

准备 Rust 1.99 和 Node.js 24，在仓库目录运行：

```sh
npm --prefix web ci
npm --prefix web run build
cargo run --locked --release
```

## 🌱 首次启动

1. 在终端或容器日志中找到首次启动生成的 **管理员密钥**。它只显示一次，记得保存好。
2. 在运行云团的机器上打开 <http://127.0.0.1:9876>，用管理员密钥登录。
3. 在 Cloudflare 创建 API Token，给目标 Zone 授予 **Zone 读取**和 **DNS 编辑**权限。
4. 打开面板的「服务配置」，填入 API Token 和同一 Zone 下的域名，例如 `home.example.com` 和 `nas.example.com`。保存后，云团会自动查询 Zone ID 并开始同步。

## 🍵 配置小抄

- ⚙️ **同步设置** · 面板可以调整域名、Token、同步间隔和备用 IP 来源。默认每 300 秒同步一次，手动与定时同步共用 30 秒冷却。
- 🗝️ **找回管理员访问** · 本机部署时，在原启动目录用 `./ddns-rs set-admin` 重置密钥，再重启服务。Compose 部署时，运行 `docker compose exec ddns-rs /app/ddns-rs set-admin /config/config.toml /config/cloudflare.key`，再执行 `docker compose restart ddns-rs`。启动和凭据命令均支持传入配置路径与加密密钥路径。自定义目录需要预先创建，配置文件与密钥请分别备份。
- 🏡 **反向代理** · 默认只监听本机。可在同主机用 Nginx 转发到 `127.0.0.1:9876`，并保留 `Authorization` 请求头。面板应部署在独立域名的根路径。若监听非回环地址，在 `trusted_proxies` 中填写允许连接的代理 IP 或 CIDR。
- 🌙 **CGNAT** · 云团会同步检测到的公网出口 IPv4。运营商使用 CGNAT 时，从公网访问内网服务还需要单独配置入站方案。

更多字段见 [配置示例](config.example.toml)。
