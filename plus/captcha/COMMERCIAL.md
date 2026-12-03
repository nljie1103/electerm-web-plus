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
4. 在登录安全设置中选择 Turnstile，填写下表字段。

| 控制台字段 | 项目配置 |
|:---|:---|
| Sitekey | `TURNSTILE_SITE_KEY` |
| Secret key（秘密） | `TURNSTILE_SECRET_KEY` |
| 实际登录主机名 | `TURNSTILE_HOSTNAME` |

官方测试密钥不可用于项目正式保护。服务端校验有效票据、域名、`action=login` 和本次挑战 ID（cdata）。

[官方入门](https://developers.cloudflare.com/turnstile/get-started/) · [服务端验证](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

---

## 🔐 Google reCAPTCHA

当前接入使用 Google Cloud reCAPTCHA Enterprise API（CreateAssessment），**不是旧版 SiteVerify**。

1. 登录 Google Cloud，创建或选择独立项目，记录 Project ID（不是数字项目编号）。
2. 在项目中启用 reCAPTCHA Enterprise API，进入 reCAPTCHA 管理页面创建网站密钥。
3. 选择网站 Checkbox 类型（不是 Score-only/Invisible），设置实际登录域名并保留域名验证。
4. 在 APIs & Services → Credentials 中创建 API key，将 API 限制为 reCAPTCHA Enterprise API；服务器有固定出口时可限制其 IP。不要使用网站 Referrer 限制来代替服务端 API key 的访问限制。
5. 核对项目额度和结算设置；不使用固定测试评分或测试密钥。将网站密钥和 API key 分别填写到项目配置。

| 控制台字段 | 项目配置 |
|:---|:---|
| Project ID | `RECAPTCHA_PROJECT_ID` |
| Checkbox 网站密钥 | `RECAPTCHA_SITE_KEY` |
| Google Cloud API key（秘密） | `RECAPTCHA_API_KEY` |
| 实际登录主机名 | `RECAPTCHA_HOSTNAME` |
| 最低风险评分 | `RECAPTCHA_MIN_SCORE`（默认 0.5；0.1–1.0，按 0.1 递增） |

不要把旧版 reCAPTCHA Secret key、OAuth 客户端密钥或服务账户 JSON 填入 API key 字段。服务端要求 token 有效、域名正确、`action=LOGIN` 且评分达到阈值；额度耗尽或缺少评分会拒绝登录。新站点应通过实际流量验收后再调整阈值。

[创建网站密钥](https://docs.cloud.google.com/recaptcha/docs/create-key-website) · [创建评估](https://docs.cloud.google.com/recaptcha/docs/create-assessment-website) · [API key 管理](https://docs.cloud.google.com/docs/authentication/api-keys)

---

## 🧩 hCaptcha

1. 注册或登录 hCaptcha，按实际需求选择可用套餐。
2. 在 Sites 中新增站点，配置实际登录域名，复制 Sitekey。
3. 在 Settings 中获取或生成验证 Secret；重新生成可能影响其他正在使用旧 Secret 的应用，请先确认影响范围。
4. 在登录安全设置中选择 hCaptcha 并填写字段。

| 控制台字段 | 项目配置 |
|:---|:---|
| Sitekey（UUID） | `HCAPTCHA_SITE_KEY` |
| Secret（秘密） | `HCAPTCHA_SECRET_KEY` |

使用真实站点密钥，不能使用官方固定测试密钥。域名白名单在供应商后台配置；本项目服务端发送预期 sitekey 并检查 Siteverify 成功结果。

[官方开发指南](https://docs.hcaptcha.com/) · [站点及 Secret 配置](https://docs.hcaptcha.com/switch)

---

## ☁️ 腾讯云验证码

1. 登录腾讯云，按控制台要求完成身份认证、产品开通及套餐确认。
2. 进入验证码控制台，创建面向 Web 的验证码应用，设置实际业务场景和域名白名单。
3. 在验证码列表复制 CaptchaAppId 和 AppSecretKey。
4. 在访问管理（CAM）的 API 密钥管理中创建用于后端调用的 SecretId、SecretKey。建议使用专用子账号及最小权限策略，仅授予必要的验证码核查权限；不要复用主账号全权密钥。
5. 在项目中选择腾讯验证码并填写全部四项。

| 控制台字段 | 项目配置 |
|:---|:---|
| CaptchaAppId（数字） | `TENCENT_APP_ID` |
| AppSecretKey（秘密） | `TENCENT_APP_SECRET` |
| API SecretId | `TENCENT_SECRET_ID` |
| API SecretKey（秘密） | `TENCENT_SECRET_KEY` |

验证码控制台只生成 CaptchaAppId 和 AppSecretKey 两项。SecretId 与 SecretKey 不是重复字段，而是调用官方云 API 的签名凭据，须在访问管理（CAM）中另外创建。项目界面将这两组凭据分开显示；建议使用专用最小权限子账号。

CaptchaAppId 不等于腾讯云账号 APPID。当前使用官方中国站 SDK 端点 `captcha.tencentcloudapi.com` 的 `DescribeCaptchaResult`，不要将仅适用于其他接口或国际站的配置直接混用。代理部署时 UserIp 取直接连接对端，必须现场核实票据验证是否适用该网络拓扑。

[快速入门](https://cloud.tencent.com/document/product/1110/36839) · [操作指南](https://cloud.tencent.com/document/product/1110/36831) · [服务端 API](https://cloud.tencent.com/document/api/1110/36926)

---

## 🧠 极验 GT4

1. 按极验官方第四代产品入门指引提交账号申请；如需审核，等待供应商发送注册或开通指引。
2. 登录产品后台，进入业务管理，创建 Web 登录业务场景。
3. 选择第四代行为验证（GT4），配置适用策略及供应商要求的域名。
4. 获取该场景的验证 ID 和 KEY，在项目中选择极验并填写对应字段。

| 控制台字段 | 项目配置 |
|:---|:---|
| captcha_id | `GEETEST_ID` |
| captcha_key（秘密） | `GEETEST_KEY` |

不能混用第三代 GT3 密钥。当前服务端使用 GT4 二次校验接口，基于 captcha_key 生成 HMAC-SHA256 sign_token。

[官方入门](https://docs.geetest.com/gt4/overview/guide/beginner) · [第四代接入手册](https://docs.geetest.com/gt4/handbook/) · [服务端接入](https://docs.geetest.com/gt4/deploy/server)

---

## ⚙️ 在 Electerm Web Plus 启用

配置页面为每个商业平台显示字段填写进度，包括尚未启用的平台；字段齐全不表示真实服务端验证已经成功。启动环境提供的密钥只显示配置状态，不返回其明文。网页已保存的商业平台密钥可在对应平台点击「查看已保存密钥」，每次需要完整登录后的两分钟内一次性授权，30 秒后或离开窗口自动隐藏，并记录安全审计。此操作会将所选平台的已保存密钥临时返回当前浏览器，务必在可信设备操作；不开放 TOTP 种子、SMTP 密码或主机启动密钥的查看接口。

推荐先在启用了 `PLUS_SECURITY_DIR` 的实例中通过登录安全设置配置；也可在主机 `.env` 中使用[完整环境变量示例](../../.sample.env)。已经保存的安全配置可能覆盖启动环境的相应字段。

1. 保持已有登录策略，完整重新登录，在两分钟内保存新增提供商及密钥。保存后并不立即改变正在运行的登录策略。
2. 再次完整登录，在两分钟内点击「测试已保存验证码」，完成挑战后点击「测试服务端验证」。测试通过不等于真实生产环境已完成验收。
3. 保留旧策略、备份安全配置数据库和密钥，确认主机访问权限，才重启服务。
4. 在独立浏览器窗口使用实际 HTTPS 域名测试正确、错误、过期及重复提交，以及正常登录后的连接。
5. 多选验证码时必须全部通过，建议从单个提供商开始验收。

> **重要：** Turnstile、hCaptcha 和 reCAPTCHA 使用同源 iframe 兼容官方组件，同源 iframe 不是安全隔离边界。启用时必须信任相关供应商脚本。密钥仅放服务端，不写入前端、截图、日志或 Git。服务不可用时不自动放行。

---

## 🔧 排错与恢复

| 现象 | 核查事项 |
|:---|:---|
| 无法保存 | 密钥格式、必填字段、提供商类型、管理鉴权时效 |
| 组件不加载 | 浏览器网络、域名白名单、供应商脚本、iframe 兼容性 |
| 组件成功但登录失败 | 服务端校验、密钥匹配、来源、评分、额度和挑战时效 |
| 保存后登录仍使用旧策略 | 检查保存/运行版本差异，按提示重启 |
| 重启后无法登录 | 使用主机权限恢复，不在公网临时关闭密码 |

紧急恢复时，可在受控主机停止服务、备份配置，并使用 `PLUS_SECURITY_RECOVERY=1` 暂时忽略持久化安全设置。必须先准备已验证的强密码及可用的启动环境策略，限制入口为可信网络；修复配置后取消恢复模式并重启。恢复模式不会提供安全设置后台，不应删除原数据库或密钥。

[返回项目首页](../../README.md) · [接入与验收](README.md)
