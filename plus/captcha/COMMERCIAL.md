<div align="center">

# 商业验证码申请教程

**Electerm Web Plus · 五种商业验证码配置指南**

[返回项目首页](../../README.md) · [English README](../../README_EN.md) · [验证策略与验收](README.md)

</div>

---

## 📖 开始之前

本教程适用于当前开发预览版。申请步骤依据供应商公开文档整理（2026-12-03），并与项目实际服务端字段核对；未使用真实商业账户完成全流程联调。各供应商的套餐、地区资格、实名审核和免费额度可能变化，请在控制台确认费用，不默认开通付费服务。

先启用密码登录并保留主机恢复权限。准备实际 HTTPS 登录域名，在代理后固定 `PUBLIC_ORIGIN`（例如 `https://login.example.com`）。下文域名仅作示例。供应商后台填写域名时通常只填主机名，不带协议、路径及端口。

| 服务 | 配置值 | 官方入口 |
|:---|:---|:---|
| Cloudflare Turnstile | `turnstile` | [Cloudflare 控制台](https://dash.cloudflare.com/) |
| Google reCAPTCHA | `recaptcha` | [Google Cloud 控制台](https://console.cloud.google.com/) |
| hCaptcha | `hcaptcha` | [hCaptcha 控制台](https://dashboard.hcaptcha.com/) |
| 腾讯云验证码 | `tencent` | [验证码控制台](https://console.cloud.tencent.com/captcha) |
| 极验 GT4 | `geetest` | [官方申请指引](https://docs.geetest.com/gt4/overview/guide/beginner) |

无需申请密钥的本地方案见[登录验证配置](README.md)和[天爱部署指南](../tianai/README.md)。

---

## 🛡️ Cloudflare Turnstile

1. 登录 Cloudflare 控制台，进入 Turnstile，新增 Widget。
2. 填写识别名称与实际登录主机名，建议选择 Managed 模式。
3. 创建后复制 Sitekey 与 Secret key；无需把域名 DNS 强制迁移到 Cloudflare。
4. 进入新 Widget 详情，确认 Hostname Management 中包含实际主机名；复制 Sitekey 和 Secret key，分别填入项目对应字段。
5. 保存密钥后在独立测试平台选择 Turnstile，完成挑战及服务端验证，再启用。Managed 模式可能自动通过，不保证出现图形挑战。

| 控制台字段 | 项目配置 |
|:---|:---|
| Sitekey | `TURNSTILE_SITE_KEY` |
| Secret key（秘密） | `TURNSTILE_SECRET_KEY` |
| 实际登录主机名 | `TURNSTILE_HOSTNAME` |

官方测试密钥不可用于项目正式保护。服务端校验有效票据、域名、`action=login` 和本次挑战 ID（cdata）。

[官方入门](https://developers.cloudflare.com/turnstile/get-started/) · [服务端验证](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

---

## 🔐 Google reCAPTCHA（重点：完整申请步骤）

当前实现使用 Google Cloud 的 reCAPTCHA Enterprise API（部分新版控制台称为 Google Cloud Fraud Defense），采用 **网站 Checkbox 复选框**，不使用旧版 SiteVerify。一个网站密钥、一个云 API 密钥，二者不能混填。

### 第一步：新建或选择 Google Cloud 项目

1. 打开 [Google Cloud 项目管理](https://console.cloud.google.com/projectselector2/home/dashboard)，使用 Google 账号登录。
2. 点击「创建项目」，填写名称，例如 Electerm Login；记录项目 ID，而不是项目显示名称或纯数字项目编号。也可以在现有项目中操作。
3. 检查顶部项目选择器，后续启用 API、创建网站密钥、创建 API 密钥均须在**同一个项目**中完成。
4. 查看当前套餐、请求配额及结算要求，是否需要绑定付款方式以控制台为准。不要启用不需要的付费服务。

### 第二步：启用 reCAPTCHA Enterprise API

打开 [API 库中的 reCAPTCHA Enterprise API](https://console.cloud.google.com/apis/library/recaptchaenterprise.googleapis.com)，确认顶部是第一步的项目，点击「启用」。如果显示「管理」，说明已经启用。服务标识是 `recaptchaenterprise.googleapis.com`。

### 第三步：创建网站密钥（Site key）

1. 打开 [reCAPTCHA 管理页面](https://console.cloud.google.com/security/recaptcha)，点击创建密钥。
2. 显示名称可自行填写，例如 Electerm Web Plus；平台选择网站 / Web。
3. 域名中添加实际登录页的主机名，例如 `login.example.com`。不要填写 `https://`、路径、端口、尾部斜杠或其他域名。保留域名校验。
4. 在额外设置（Next Step / Additional settings）打开 Will you use challenges?（是否使用挑战），选择复选框挑战的安全级别。创建后确认 Type 显示 Website · Checkbox，若显示 Website · Score 则不能用于当前组件。不要选择纯评分、Invisible 或策略挑战密钥。已有密钥应检查类型，不合适则创建新的。
5. 创建后进入密钥详情，复制网站密钥详情中的 ID（Key ID），填入项目的「复选框站点密钥」。不要复制其下方的 Secret key；两者格式相似但用途不同。这不是旧版 secret key。

### 第四步：创建 Google Cloud API key（最容易漏掉）

1. 打开 [API 和服务 → 凭据](https://console.cloud.google.com/apis/credentials)，确认项目一致。
2. 点击「创建凭据」→「API 密钥」。如果先出现密钥配置页面，使用标准 API 密钥，不必绑定服务账号。
3. API 限制选择「限制密钥」，在服务列表选择 reCAPTCHA Enterprise API；保存。若列表没有该服务，返回第二步启用。
4. 应用限制：服务端有固定出站 IP 时设置 IP 地址限制；动态出站测试实例无法稳定使用 IP 限制，可先保留应用限制为无，但必须限制 API 范围并保护密钥。不要选择网站 HTTP Referrer，因为本项目由后端调用评估 API，而非浏览器。
5. 复制新 API key（通常以 AIza 开头），填入「谷歌云 API 密钥」。不要复制网站密钥、旧版 secret、OAuth 密钥或服务账户 JSON。

### 第五步：Electerm 配置对照

| Google 控制台 | Electerm 字段 | 示例（非真实密钥） |
|:---|:---|:---|
| 项目 ID | `RECAPTCHA_PROJECT_ID` | electerm-login-123 |
| Checkbox Key ID | `RECAPTCHA_SITE_KEY` | 网站密钥 |
| API 和服务 → 凭据 → API key | `RECAPTCHA_API_KEY` | AIza... |
| 网站主机名 | `RECAPTCHA_HOSTNAME` | login.example.com |
| 最低风险评分 | `RECAPTCHA_MIN_SCORE` | 0.5（可留空，默认 0.5） |

先仅填写并保存字段，不选择 reCAPTCHA 为登录验证码。在「测试验证码平台」选择谷歌人机验证，点击「测试已保存验证码」→ 勾选复选框并按提示完成挑战 → 测试服务端验证。成功后才选用该平台，保存立即生效。评分阈值建议先保留默认值；官方复选框并不保证每次都出现图形题。

### 第六步：常见错误

| 现象 | 核查方向 |
|:---|:---|
| 无法保存 | 四个必填项，项目 ID 与项目编号区别，纯主机名，评分格式 |
| 网站密钥无效 / Invalid key type | 密钥是否 Web Checkbox，是否误填 API key |
| 域名错误 | Google 网站密钥的域名白名单与项目的登录域名必须匹配 |
| 组件成功但后端失败 | Enterprise API 是否启用；API key 与网站密钥是否同项目；API 限制是否包含 Enterprise API；IP 限制是否匹配服务器；额度及评分 |
| Google 网络加载失败 | 浏览器可访问 google.com/recaptcha；服务器可访问 recaptchaenterprise.googleapis.com；检查防火墙及地域网络 |

显式渲染 Checkbox 模式在官方评估文档中说明可能没有 action；当前适配不强制空 action 失败，但拒绝与 LOGIN 冲突的非空 action。仍必须通过官方评估的 tokenProperties.valid、精确 hostname 与数值风险评分校验，不会因前端成功就放行。

[创建网站密钥](https://docs.cloud.google.com/recaptcha/docs/create-key-website) · [显式渲染复选框](https://docs.cloud.google.com/recaptcha/docs/instrument-web-pages-with-checkbox) · [创建评估](https://docs.cloud.google.com/recaptcha/docs/create-assessment-website) · [API key 管理](https://docs.cloud.google.com/docs/authentication/api-keys)

---|:---|
| Project ID | `RECAPTCHA_PROJECT_ID` |
| Checkbox 网站密钥 | `RECAPTCHA_SITE_KEY` |
| Google Cloud API key（秘密） | `RECAPTCHA_API_KEY` |
| 实际登录主机名 | `RECAPTCHA_HOSTNAME` |
| 最低风险评分 | `RECAPTCHA_MIN_SCORE`（默认 0.5；0.1–1.0，按 0.1 递增） |

不要把旧版 reCAPTCHA Secret key、OAuth 客户端密钥或服务账户 JSON 填入 API key 字段。显式渲染 Checkbox 模式的评估可能不返回 action；服务端要求 token 有效、域名正确、评分达到阈值，若返回非空 action 则须为 LOGIN；额度耗尽或缺少评分会拒绝登录。新站点应通过实际流量验收后再调整阈值。

[创建网站密钥](https://docs.cloud.google.com/recaptcha/docs/create-key-website) · [创建评估](https://docs.cloud.google.com/recaptcha/docs/create-assessment-website) · [API key 管理](https://docs.cloud.google.com/docs/authentication/api-keys)

---

## 🧩 hCaptcha

1. 注册或登录 hCaptcha，按实际需求选择可用套餐。
2. 在 Sites 中新增站点，配置实际登录域名，复制 Sitekey。
3. 在 Settings 中获取或生成验证 Secret；重新生成可能影响其他正在使用旧 Secret 的应用，请先确认影响范围。
4. 打开 Sites → 对应站点 → Domain allowlisting。如果启用白名单，添加实际登录域名并保存，检查 Detected domains 中是否标记 Not allowed。不要误填 URL 或其他站点。
5. 在 Settings → Secret（或账户级 Secret 管理）复制与该站点所属账户对应的验证密钥，不能填入网站密钥字段。
6. 在项目中保存字段而不启用，单独测试 hCaptcha，必须通过服务端 Siteverify 后再启用。

| 控制台字段 | 项目配置 |
|:---|:---|
| Sitekey（UUID） | `HCAPTCHA_SITE_KEY` |
| Secret（秘密） | `HCAPTCHA_SECRET_KEY` |

使用真实站点密钥，不能使用官方固定测试密钥。域名白名单在供应商后台配置；本项目服务端发送预期 sitekey 并检查 Siteverify 成功结果。

[官方开发指南](https://docs.hcaptcha.com/) · [域名白名单](https://docs.hcaptcha.com/domain-allowlisting) · [站点及 Secret 配置](https://docs.hcaptcha.com/switch)

---

## ☁️ 腾讯云验证码

1. 确认账号所属站点：[中国站](https://console.cloud.tencent.com/captcha) 或 [国际站](https://console.tencentcloud.com/captcha)。按所属站点开通产品、核实套餐，并在 Electerm 的「腾讯云账号所属站点」选择对应选项。国际站与中国站的 AppId 和 API 凭据不能混用。
2. 进入验证码控制台，创建面向 Web 的验证码应用，设置实际业务场景和域名白名单。
3. 在验证码列表复制 CaptchaAppId 和 AppSecretKey。
4. 打开 [访问管理 CAM 用户列表](https://console.cloud.tencent.com/cam/user)，新建专用子用户，授权仅验证码服务所需权限。腾讯官方票据校验指南推荐 QcloudCaptchaFullAccess 策略；有条件可进一步限制必要 API。不要使用主账号全权密钥。进入 [API 密钥管理](https://console.cloud.tencent.com/cam/capi) 创建该子用户的 SecretId、SecretKey，复制并安全保存。
5. 在项目中选择账号所属站点并填写全部四项，保存但不启用。单独测试腾讯云验证码，确认服务端通过。
6. 如需每次出现图形滑块，在同一个 CaptchaAppId 的验证管理 → 安全配置中选择始终验证/关闭智能免验证与无感验证，并选择滑块拼图。保存后等待平台配置生效。客户端类型必须为 Web/App、不能是小程序；确保不是国际站独立应用 ID 与中国站 SDK 混用。当前尚不支持 CaptchaAppId 强制加密鉴权（aidEncrypted），不要在该接入模式启用它。

| 控制台字段 | 项目配置 |
|:---|:---|
| 账号所属站点 | `TENCENT_REGION`（cn / intl） |
| CaptchaAppId（数字） | `TENCENT_APP_ID` |
| AppSecretKey（秘密） | `TENCENT_APP_SECRET` |
| API SecretId | `TENCENT_SECRET_ID` |
| API SecretKey（秘密） | `TENCENT_SECRET_KEY` |

验证码控制台只生成 CaptchaAppId 和 AppSecretKey 两项。SecretId 与 SecretKey 不是重复字段，而是调用官方云 API 的签名凭据，须在访问管理（CAM）中另外创建。项目界面将这两组凭据分开显示；建议使用专用最小权限子账号。

CaptchaAppId 不等于腾讯云账号 APPID。官方 SDK 可能依据平台设置返回正常票据而无需互动，项目无法从票据推断人是否实际拖动滑块。若明确要求每次交互，必须核实同一 AppId 的策略；项目仍拒绝容灾票据、错误回调和未通过服务端核查的票据。项目按 TENCENT_REGION 选择前后端官方接口。中国站使用 TJCaptcha.js 与 captcha.tencentcloudapi.com；国际站使用 https://ca.turing.captcha.qcloud.com/TJNCaptcha-global.js 与 captcha.intl.tencentcloudapi.com。两者均调用 DescribeCaptchaResult。保留始终验证与拦截策略托管；项目明确禁用自动勾选。切换所属站点保存后，如当前页面已加载旧 SDK，请刷新网页再测试。代理部署时 UserIp 取直接连接对端，必须现场核实票据验证是否适用该网络拓扑。

[快速入门](https://cloud.tencent.com/document/product/1110/36839) · [操作指南](https://cloud.tencent.com/document/product/1110/36831) · [服务端 API](https://cloud.tencent.com/document/api/1110/36926) · [票据核查及 CAM 授权](https://cloud.tencent.com/document/product/1110/75489) · [不弹出验证码的排查](https://cloud.tencent.com/document/faq/1110/36828)

---

## 🧠 极验 GT4

1. 按极验官方第四代产品入门指引提交账号申请；如需审核，等待供应商发送注册或开通指引。
2. 登录产品后台，进入业务管理，创建 Web 登录业务场景。
3. 选择第四代行为验证（GT4），配置适用策略及供应商要求的域名。
4. 进入业务场景的部署配置 / 部署检测，找到客户端和服务端部署信息。复制同一场景的验证 ID 与 KEY，不要使用其他场景的 KEY；按后台提示完成部署检测。
5. 在项目中保存字段，单独测试极验，完成服务端验证后再启用。

| 控制台字段 | 项目配置 |
|:---|:---|
| captcha_id | `GEETEST_ID` |
| captcha_key（秘密） | `GEETEST_KEY` |

不能混用第三代 GT3 密钥。当前服务端使用 GT4 二次校验接口，基于 captcha_key 生成 HMAC-SHA256 sign_token。

[官方入门](https://docs.geetest.com/gt4/overview/guide/beginner) · [第四代接入手册](https://docs.geetest.com/gt4/handbook/) · [服务端接入](https://docs.geetest.com/gt4/deploy/server)

---

## ⚙️ 在 Electerm Web Plus 启用

配置页面为每个商业平台显示字段填写进度，包括尚未启用的平台；字段齐全不表示真实服务端验证已经成功。启动环境提供的密钥只显示配置状态，不返回其明文。网页已保存的商业平台密钥可在对应平台点击「查看已保存密钥」，需要有效管理员会话，30 秒后或离开窗口自动隐藏，并记录安全审计。此操作会将所选平台的已保存密钥临时返回当前浏览器，务必在可信设备操作；不开放 TOTP 种子、SMTP 密码或主机启动密钥的查看接口。

推荐先在启用了 `PLUS_SECURITY_DIR` 的实例中通过登录安全设置配置；也可在主机 `.env` 中使用[完整环境变量示例](../../.sample.env)。已经保存的安全配置可能覆盖启动环境的相应字段。

1. 在独立测试实例验收提供商，并备份正式实例安全配置数据库及密钥，确认主机恢复权限。
2. 先保存密钥，不修改已启用的平台。在「测试验证码平台」选择目标平台，点击「测试已保存验证码」，完成挑战，再点击「测试服务端验证」。
3. 测试成功后再选用该平台并保存；保存成功后立即应用新登录策略，无须重启。真实商业服务仍须使用实际域名验收。
4. 在独立浏览器窗口使用实际 HTTPS 域名测试正确、错误、过期及重复提交，以及正常登录后的连接。
5. 多选验证码时必须全部通过，建议从单个提供商开始验收。

> **重要：** Turnstile、hCaptcha 和 reCAPTCHA 直接使用官方原生组件，供应商脚本在当前页面运行，不构成安全隔离边界。启用时必须信任相关供应商脚本。密钥仅放服务端，不写入前端、截图、日志或 Git。服务不可用时不自动放行。

---

## 🔧 排错与恢复

| 现象 | 核查事项 |
|:---|:---|
| 无法保存 | 密钥格式、必填字段、提供商类型、登录会话及请求来源 |
| 组件不加载 | 浏览器网络、域名白名单、供应商脚本、iframe 兼容性 |
| 组件成功但登录失败 | 服务端校验、密钥匹配、来源、评分、额度和挑战时效 |
| 保存后登录仍使用旧策略 | 刷新登录页，核查保存/运行版本是否一致 |
| 应用新策略后无法登录 | 使用主机权限恢复，不在公网临时关闭密码 |

紧急恢复时，可在受控主机停止服务、备份配置，并使用 `PLUS_SECURITY_RECOVERY=1` 暂时忽略持久化安全设置。必须先准备已验证的强密码及可用的启动环境策略，限制入口为可信网络；修复配置后取消恢复模式并重启。恢复模式不会提供安全设置后台，不应删除原数据库或密钥。

[返回项目首页](../../README.md) · [接入与验收](README.md)

腾讯国际站：[Web 接入](https://www.tencentcloud.com/zh/document/product/1159/49680) · [票据核查](https://www.tencentcloud.com/zh/document/api/1159/50367) · [JS 迁移指引](https://www.tencentcloud.com/zh/document/product/1159/73397)。
