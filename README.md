# ☁️ Cloudflare-Panel ✨

Cloudflare-Panel 是非官方的自托管 Cloudflare 管理面板，支持 IPv4 DDNS、DNS 记录、Cloudflare Tunnel、私有网络路由和自定义主机名，并提供 Cloudflare API 控制台。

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
npm --prefix web ci
npm --prefix web run build
cargo run --locked --release
```

🌸 首次启动时，服务会自动生成随机初始化管理员密钥，并在服务日志中记录一次。Docker 部署可在容器日志中查看。打开 <http://127.0.0.1:9876>，用初始化密钥登录，设置新密钥后即可进入面板。更换后，初始化密钥立即失效。

## 🗝️ Cloudflare API Token 权限

到 [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) 创建自定义 Token。DDNS 和 DNS 管理需要前两项，其余权限按功能添加。

| 功能                                     | 范围    | 权限                 | 级别 |
| ---------------------------------------- | ------- | -------------------- | ---- |
| 识别域名所属 Zone                        | Zone    | Zone                 | Read |
| DDNS 和 DNS 记录管理                     | Zone    | DNS                  | Edit |
| Tunnel、连接器、公开主机名和私有网络路由 | Account | Cloudflare Tunnel    | Edit |
| Cloudflare for SaaS 自定义主机名         | Zone    | SSL and Certificates | Edit |

将 Zone 权限限定到目标域名所属的 Zone，使用 Tunnel 时将 Account 权限限定到该 Zone 所属账户。使用 API 控制台时，按目标接口列出的权限添加。[Cloudflare 权限参考](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)

🌱 登录面板后，在「概览」点击「开始配置」，粘贴 Token 并填写同一 Zone 下要同步的域名。
