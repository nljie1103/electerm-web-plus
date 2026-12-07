# 生产部署与恢复

当前为开发预发布版本，不能视为完成公网多租户生产认证。仅允许受信任用户试运行；必须开启登录认证并通过 HTTPS 反向代理访问。不要使用真实凭据进行压力测试。

## 安装

首次推荐使用根 README 的固定版本一条命令安装；也可在检出的版本目录执行 `bash plus/install.sh`。本机/SSH 隧道模式默认不额外要求公网域名；公网必须设置实际 HTTPS PUBLIC_ORIGIN，并配置反向代理。默认单容器、独立隔离服务只在显式选择时启动。详见[环境变量与可视化配置](ENVIRONMENT.md)。

设置强随机管理员密码和浏览器实际 HTTPS origin（不含尾部斜杠）：
```sh
export SERVER_PASS='替换为强随机密码'
export PUBLIC_ORIGIN='https://electerm.example.org'
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:5577/healthz
```
代理必须支持 WebSocket 升级，不得在公网开放应用端口。容器使用非 root 用户、能力限制、持久化卷及健康检查。新卷使用私有目录。已有卷须由管理员确认 uid 1000、目录权限 0700；不要递归放宽整个宿主机数据目录。未启用多用户时仍保持单用户。

## 数据与备份

Plus 新 Docker 部署默认启用书签与认证 profile 的 AES-256-GCM 静态存储保护。旧源码部署可在停机冷备后设置 `PLUS_BOOKMARK_ENCRYPTION=1`；启动时迁移原有书签及 profile，保持逻辑数据与授权身份。密钥位于 PLUS_SECURITY_DIR/bookmark-data.key，必须与 DB 配套备份。启用后的数据库不能交由旧版或桌面端直接读取；降级应恢复迁移前完整备份。缺少密钥时启动失败，不自动重新生成。加密不保护运行中已获管理员或服务账户权限的访问，不覆盖其他上游表、日志或历史备份；历史备份须单独加密并限制访问。

停止应用后对完整 /state（数据库、所有安全密钥、known_hosts、HOME）进行一致冷备。另备份 Compose 参数、反向代理配置及管理员密码，禁止提交 Git。备份文件 0600，使用外部加密保管。恢复到新的空卷，保持文件属主及权限，先在隔离实例执行完整性检查、登录、授权、MFA、主机密钥验证，再切换代理。回滚使用相同版本镜像和与该版本匹配的备份，不用旧程序读取已迁移数据。

## 容量与健康

默认每实例 64 条成员 SSH/SFTP 连接、每账户 4 条，可使用 PLUS_MAX_CONNECTIONS（1–256）和 PLUS_MAX_CONNECTIONS_PER_ACCOUNT（1–16）调整；提高限额必须先测量内存和文件描述符。密码哈希保持两个并发工作槽，有限排队（最多 128 等待，10 秒超时，单账户最多 2 个待处理请求），超限返回 429。重新提交需重新完成人机验证。不得取消保护。终端 Shell 权限等同远端账户本身权限，面板 SFTP 角色不是文件沙箱。SFTP 单文件 1 MiB。

/healthz 为进程启动与 HTTP 存活探针，不代表远端 SSH、验证码供应商或全部数据库写入均正常。生产需额外监控 RSS、CPU、错误率、磁盘余量、连接成功率、证书及备份恢复；长期负载、ARM64、多副本、商业验证码真实联调尚需验收。


## 实验性：可选独立商业验证码测试来源

Google 官方 SDK 的 Worker 不兼容继承 opaque-origin 的 iframe。管理员后台默认使用厂商官方原生 SDK，开始测试前显示第三方脚本信任风险；只有显式选择“隔离测试（实验性）”才启用沙箱。腾讯、极验和 Google 隔离测试可使用同一个专用静态 HTTPS 来源，各自使用限定厂商资源的 CSP。此功能默认关闭，兼容性及真实验签未保证。正式登录仍使用原来的配置与 hostname 校验。默认部署不需要额外服务。

- 主应用设置 `PUBLIC_ORIGIN=https://electerm.example.org` 和 `PLUS_CAPTCHA_TEST_ORIGIN=https://captcha.example.net`。两个 hostname 必须不同，不允许仅改端口。
- Compose 部署可设置上述两个主应用环境变量后执行 `docker compose --profile captcha-test up -d --build`，再为独立端口配置 HTTPS 反向代理。也可在独立进程或独立容器运行 `node plus/captcha/test-host.js`，设置 `CAPTCHA_TEST_PARENT_ORIGIN=https://electerm.example.org`、`CAPTCHA_TEST_PUBLIC_ORIGIN=https://captcha.example.net`、`CAPTCHA_TEST_PORT=5579`。通过独立 HTTPS 反向代理访问；容器部署时设置 `CAPTCHA_TEST_BIND=0.0.0.0`，仅将端口映射到宿主机回环。
- 静态进程仅需要已构建的 test-frame.html 和 test-frame.js（默认 dist/assets/plus-captcha，可通过 CAPTCHA_TEST_ASSETS 指定）。不要传入主应用环境变量、密码、厂商密钥或挂载 /state；不得将该 hostname 代理到主应用。
- 在相应厂商控制台授权专用测试 hostname（Google 使用原 Checkbox 密钥允许域名）。仅显式选择高级隔离测试时核验专用 hostname，原生后台测试与正式登录严格核验 RECAPTCHA_HOSTNAME。没有配置专用来源时，高级模式仍保留 opaque-origin 测试框架；高级模式不会自动回退原生方式。原生测试结束后建议刷新整个网页，切换隔离模式之前必须刷新，避免残留第三方脚本。
- 独立静态框架仅对指定管理员 origin 开放嵌入；它与应用不共享 hostname、会话或 API。各页面仅允许对应厂商资源；不提供转发接口。实验性隔离测试不承诺真实验签成功；默认原生模式的真实验收仍须独立完成。
