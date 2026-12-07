# 环境变量与可视化配置

默认 Docker Compose 单容器部署，首次安装仅需生成管理员密码。保存面板配置后，已保存的安全策略优先于启动环境默认值；不要将密钥写入公开仓库。

## 面板在线配置

入口：管理员 → 登录安全。所有字段经过服务端白名单与格式校验，保存在加密安全配置库中。更换登录策略可能撤销其他会话。无需重启。

| 配置变量 | 功能 / 默认值 |
| --- | --- |
| CAPTCHA_TYPE | none；支持 image、altcha、tianai、tencent、geetest、turnstile、hcaptcha、recaptcha，逗号分隔组合 |
| TIANAI_TYPE、TIANAI_MODE | SLIDER；random 或 all |
| TENCENT_REGION、TENCENT_APP_ID、TENCENT_APP_SECRET、TENCENT_SECRET_ID、TENCENT_SECRET_KEY | 腾讯站点及服务端凭据 |
| GEETEST_ID、GEETEST_KEY | 极验凭据 |
| TURNSTILE_SITE_KEY、TURNSTILE_SECRET_KEY、TURNSTILE_HOSTNAME | Cloudflare 凭据与登录域名 |
| HCAPTCHA_SITE_KEY、HCAPTCHA_SECRET_KEY | hCaptcha 凭据 |
| RECAPTCHA_PROJECT_ID、RECAPTCHA_SITE_KEY、RECAPTCHA_API_KEY、RECAPTCHA_HOSTNAME、RECAPTCHA_MIN_SCORE | Google Enterprise 复选框密钥及阈值，默认 0.5 |
| ENABLE_EMAIL_2FA、SMTP_HOST、SMTP_PORT、SMTP_USER、SMTP_PASS、SMTP_FROM、AUTH_EMAIL | 邮件验证，默认关闭；587 STARTTLS 或 465 TLS |
| ENABLE_TOTP、TOTP_SECRET、MFA_MODE | 身份验证器，默认关闭；双因素同时启用时 all 或 any |
| ENABLE_IP_WHITELIST、IP_WHITELIST | 白名单默认关闭，必须具备可信 IP 来源 |
| ENABLE_LOGIN_IP_BAN、LOGIN_IP_FAILURE_LIMIT、LOGIN_IP_WINDOW_SECONDS、LOGIN_IP_BAN_SECONDS | 默认关闭；10 次 / 300 秒 / 900 秒 |
| ENABLE_LOGIN_GLOBAL_PAUSE、LOGIN_GLOBAL_FAILURE_LIMIT、LOGIN_GLOBAL_WINDOW_SECONDS、LOGIN_GLOBAL_PAUSE_SECONDS | 默认关闭；50 次 / 60 秒 / 60 秒 |
| PLUS_MAX_CONNECTIONS | 成员连接总上限，64（1–256） |
| PLUS_MAX_CONNECTIONS_PER_ACCOUNT | 每成员连接上限，4（1–16） |

成员模式、账户、角色、书签资源及权限使用原生用户管理面板，不能通过旧的 PLUS_MULTI_USER=1 启用不受限的上游多用户模式。

## 部署者管理的启动参数

在主机私有 .env 或进程环境中设置。面板的“部署与环境变量”仅展示明确允许的状态；密码、密钥与私有路径不会返回实际值。修改以下参数后须重启服务（Compose 重新创建容器）。公网必须设置实际 HTTPS Origin 并限制后端只能由受信反向代理访问。

| 变量 | 说明 |
| --- | --- |
| SERVER_PASS、SERVER_USER | 管理员密码、上游默认用户标识；密码必填 |
| ENABLE_AUTH | 源码部署非空即启用认证；Compose 固定开启 |
| HOST、PORT、PLUS_HOST_PORT | 源码监听地址及端口；Compose 容器内固定 0.0.0.0:5577，宿主机回环端口默认 5577 |
| PUBLIC_ORIGIN、BASE_PATH | 实际 HTTPS Origin（不含路径或尾部斜杠）、可选子路径；仅回环本地使用时 Origin 可留空 |
| DISABLE_LOCAL_TERMINAL | Compose 固定禁用本地终端 |
| DB_PATH、PLUS_SECURITY_DIR、PLUS_KNOWN_HOSTS_PATH | 数据、安全配置、SSH 信任文件；Compose 固定在 /state 下 |
| PLUS_BOOKMARK_ENCRYPTION | 书签与认证配置加密，Compose 固定开启 |
| PLUS_SECURITY_RECOVERY | 主机紧急恢复，忽略持久化配置；必须明确处理 TOTP，不能通过面板启用 |
| PLUS_LOGIN_IP_SOURCE、PLUS_TRUSTED_PROXY_IPS | disabled / direct / trusted-proxy；可信代理必须覆盖且唯一传递 X-Forwarded-For，不能通过网页自授信任 |
| TIANAI_URL、TIANAI_TOKEN | 可选外部天爱服务；默认 Docker 内置，不需要额外容器 |
| PLUS_CAPTCHA_TEST_ORIGIN | 实验性独立 HTTPS 验证码来源，默认不设置 |
| PLUS_MULTI_USER | 旧变量，仅允许空、0 或 false，使用面板启用受限成员 |
| SERVER、CDN、VIEW_FOLDER、DATA_PATH、DB_TYPE、CUSTOM_MODULES_FOLDER_PATH | 上游运行时高级配置；源码部署按上游文档配置，非 Plus 安全设置 |
| DEV_HOST、DEV_PORT、NODE_ENV、NPM_REGISTRY、JAVA_HOME | 开发/构建及运行时环境，不是在线面板配置 |
| CAPTCHA_TEST_ASSETS、CAPTCHA_TEST_BIND、CAPTCHA_TEST_PORT、CAPTCHA_TEST_PARENT_ORIGIN、CAPTCHA_TEST_PUBLIC_ORIGIN | 仅独立实验性静态服务使用，不是主应用参数 |

其他系统运行时变量如 HOME、USER、SHELL、SSH_AUTH_SOCK 由操作系统或容器管理，不应通过管理网页任意修改。完整示例参见 [.sample.env](../.sample.env)。

## .72 升级注意事项

管理员 TOTP 的已用时间步在安全数据库中持久化，升级自动增加表，不重置现有安全设置。启用 TOTP 的源码安装必须配置私有持久化 PLUS_SECURITY_DIR；没有配置时启动明确失败，而不是静默回退内存防重放。主机紧急恢复需要显式禁用 TOTP，并遵循已有恢复流程；完整备份必须包含安全数据库及原密钥。恢复旧备份会恢复到备份时的防重放状态，因此应等待验证码时间窗结束后再恢复访问。
