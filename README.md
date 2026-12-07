<div align="center">

# Electerm Web Plus

**让浏览器里的远程连接，多一层可自主控制的安全保护。**

基于 Electerm Web 的独立增强项目，面向个人自托管与远程运维场景，
保留原有终端与文件管理体验，按需启用登录安全功能。

[![Upstream](https://img.shields.io/badge/Electerm_Web-6.3.6-4263eb?style=for-the-badge)](https://github.com/electerm/electerm-web) [![Node.js](https://img.shields.io/badge/Node.js-24+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![License](https://img.shields.io/badge/License-MIT-64748b?style=for-the-badge)](LICENSE)

**简体中文** · [English](README_EN.md)

[快速开始](#quick-start) · [商业验证码申请教程](plus/captcha/COMMERCIAL.md) · [开发路线](plus/ROADMAP.md)

</div>

---

## ✨ 功能特性

| 功能 | 说明 |
|:---|:---|
| 🖥️ **远程连接** | 继承上游 SSH、SFTP、FTP、Telnet、串口、RDP、VNC、SPICE 等连接能力 |
| 🗂️ **连接管理** | 书签、会话、快捷命令、文件管理与主题等原有功能 |
| 🛡️ **登录防护** | 八种可选人机验证码，支持组合及可信 IP 白名单 |
| 🔐 **二次身份验证** | 邮箱验证码、TOTP 身份验证器、二维码绑定及一次性恢复码 |
| ⚙️ **安全设置** | 启用安全存储后，可在界面管理验证策略、测试配置及恢复上一版本设置 |
| 🧾 **会话与审计** | 服务端 Cookie 会话、空闲及最长时限、管理员会话鉴权与安全审计 |

> **开发预览（v6.3.6-plus.73）：** 默认单用户模式，可选启用多用户、独立账户及书签权限控制。普通用户可使用 /member 兼容工作台和 /member/native 原版界面预览；原版 SFTP、AI、高级书签设置及新增/删除适配尚未完成。商业验证码默认使用官方 SDK；后台隔离测试为实验性可选功能，默认无需额外容器。真实厂商验签、跨架构部署和完整验收仍待完成。本仓库不是 Electerm 官方发行版，Plus 提供开发预发布版本，暂无稳定正式版；提供 Docker 源码构建及部署示例，参见 [生产部署说明](plus/PRODUCTION.md)。

---

## 💻 系统要求

| 项目 | 要求 |
|:---|:---|
| 运行环境 | Node.js 24 或以上、npm、Git |
| 构建依赖 | Python 3、make、C/C++ 编译器 |
| 图形依赖 | 平台对应的 Skia Canvas 二进制包及系统字体 |
| 可选服务 | Docker 内置天爱；源码安装需 Java 21、Maven；邮件验证需 SMTP |

已验证 Linux AMD64/glibc 容器中安装、定向测试与生产前端构建；其他平台及 ARM64、musl 尚需验收。

---

<a id="quick-start"></a>

## 🚀 快速开始

### Docker 一条命令安装（推荐）

已安装 Git、Docker Engine、Compose 2.24+ 和 OpenSSL 的 Linux 主机，执行：

```bash
git clone --depth 1 --branch v6.3.6-plus.73 https://github.com/nljie1103/electerm-web-plus.git && cd electerm-web-plus && bash plus/install.sh
```

自动从固定版本源码构建镜像、创建私有 .env、生成随机管理员密码、启动单个应用容器并等待健康检查。密码位于 .env 的 SERVER_PASS；默认仅监听宿主机回环 127.0.0.1:5577，本机或 SSH 隧道访问。公网 HTTPS 部署需配置反向代理并设置 PUBLIC_ORIGIN，参考[生产部署说明](plus/PRODUCTION.md)。已存在 .env 不会被覆盖，升级前请冷备完整数据卷。此命令不是拉取预构建镜像，首次需要构建时间及网络。

**可视化配置：** 登录后进入“登录安全”，验证码、SMTP、TOTP、IP 白名单、登录保护及成员连接容量均可在线修改；“部署与环境变量”可查看启动参数状态。启动参数、默认值及完整字段分类见[环境变量与可视化配置](plus/ENVIRONMENT.md)，另有 [.sample.env](.sample.env)。


> **安全提示：** 未设置 `ENABLE_AUTH` 或留空时，应用允许匿名访问。任何非空值均启用密码登录。请先配置独立强密码；远程访问须使用 HTTPS、固定 `PUBLIC_ORIGIN`，限制后端端口，且建议禁用本地终端。不要直接公开开发机上的终端服务。

以下为 Linux（Debian/Ubuntu、Bash）源码安装步骤。源码公开后可直接克隆。安装及构建命令依据已验证的容器构建流程；以下宿主机完整安装流程尚未独立复测。

```bash
sudo apt-get install -y git python3 make g++ fontconfig fonts-dejavu-core openssl
git clone https://github.com/nljie1103/electerm-web-plus.git
cd electerm-web-plus

npm ci --legacy-peer-deps --ignore-scripts
npm rebuild node-pty @serialport/bindings-cpp
node build/bin/install.js
npm run vite-build
node build/bin/copy.js
```

首次运行前创建独立配置（仅用于新安装；已有配置请勿覆盖）：

```bash
umask 077
mkdir -p data/security
chmod 700 data/security
(
  set -o noclobber
  printf 'HOST=127.0.0.1\nPORT=5577\nENABLE_AUTH=1\nSERVER_PASS=%s\nDISABLE_LOCAL_TERMINAL=1\nPLUS_SECURITY_DIR=%s/data/security\n' \
    "$(openssl rand -hex 24)" "$PWD" > .env
) && npm run prod
```

浏览器访问 **http://127.0.0.1:5577**，使用本机 `.env` 中生成的 `SERVER_PASS` 登录。验证码与二次验证默认关闭，可按需启用。

---

## 📘 使用文档

| 文档 | 内容 |
|:---|:---|
| 📖 [商业验证码申请教程](plus/captcha/COMMERCIAL.md) | 五种商业服务的申请入口、密钥获取与配置步骤 |
| 🌐 [登录 IP 白名单](plus/security/IP-WHITELIST.md) | 可信 IP 来源与免验证码规则 |
| 🔑 [登录验证配置](plus/captcha/README.md) | 人机验证、组合策略、邮箱和 TOTP、服务端验收与恢复 |
| 🧩 [天爱验证码部署](plus/tianai/README.md) | 官方 Java 服务和前端 SDK |
| ⚙️ [环境变量示例](.sample.env) | 启动参数及完整配置字段 |
| 🧭 [开发路线](plus/ROADMAP.md) | 实现记录、验证范围及未完成事项 |

---

## 💾 数据与安全

| 数据 | 存储位置与保留方式 |
|:---|:---|
| 应用数据 | `DB_PATH` 指定目录，默认 `data/`；SQLite 数据库位于其 `sqlite/` 子目录 |
| 登录安全配置 | `PLUS_SECURITY_DIR` 内的 `settings.sqlite` 与 `settings.key`；配置采用 AES-256-GCM 加密 |
| 会话与挑战 | 内存保存；人机验证 120 秒、二次验证 5 分钟、会话空闲 30 分钟或最长 12 小时 |

登录安全采用六个分类栏目及当前策略概览，切换栏目保留未保存草稿，继续使用 Electerm 原生设置入口与主题。安全设置保存成功后，下次登录立即使用新策略，无须重启。有效管理员会话内可直接保存、测试及管理密钥，无须重复登录验证。首次启用或修改邮箱验证必须完成实际邮件验证码绑定。升级前停止服务并备份数据库、`.env` 和完整安全配置目录；**密钥与数据库必须配套保留**。不要将备份、密码或 API 密钥提交到 Git。安全存储加密不能防止拥有服务账户权限的攻击者读取密钥。

公网部署仅建议在完成独立验收后进行；当前按单实例运行，验证码或供应商故障不会自动降级放行。旧版 NeDB 数据需先参照[上游迁移说明](https://github.com/electerm/electerm-web)导出再导入。

---

## 🧪 开发与验证

```bash
node --test plus/tests/*.test.js test/unit/browser-auth.test.js
npm run test3
```

第一条为 Plus 与登录安全定向回归测试；第二条运行上游单元测试。当前已完成独立 Linux 容器定向测试和构建，完整验收与自动化发布仍在建设中。

---

## 📄 开源许可与致谢

本项目基于 [electerm/electerm-web](https://github.com/electerm/electerm-web) 独立开发，保留上游 **ZHAO Xudong** 的版权声明及 [MIT 许可证](LICENSE)。第三方组件遵循各自许可证；天爱前端 SDK 的许可随源码保留。

感谢 Electerm 及相关开源项目的贡献者。问题反馈请前往[本仓库 Issues](https://github.com/nljie1103/electerm-web-plus/issues)。

<div align="center">

[上游项目](https://github.com/electerm/electerm-web) · [开发路线](plus/ROADMAP.md) · [English](README_EN.md)

</div>

### 登录失败防护与上游升级

支持单 IP 临时封禁及全局暂停新登录，均默认关闭，保留原有固定退避。默认参数为 300 秒内同一来源 10 次失败封禁 900 秒，以及 60 秒内累计 50 次失败暂停新登录 60 秒。管理员与普通用户共享实际登录失败计数；独立验证码重试仍有原来的限制。触发封禁不会主动断开现有会话。计数为单进程内存状态，重启清除。全局暂停可能影响正常用户，应保留主机恢复权限。

基于官方 6.3.6，保留 Plus 的原生登录安全及用户管理。官方外部登录扩展与 Plus 内置验证码、二次验证及白名单互斥，冲突时拒绝启动或保存，不会静默降级。外部登录扩展仅用于管理员入口，普通用户仍使用 Plus 自身验证机制。详见[开发记录](plus/ROADMAP.md)和[上游文档](https://docs.electerm.org/)。
