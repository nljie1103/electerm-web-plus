# 验证码接入与验收

登录保护启用后，在环境变量或登录安全设置中选择验证码类型。默认保留原版行为。
所有启用的验证码均须由服务端验证通过；供应商不可用、票据错误或重复使用时拒绝登录。
天爱使用不具备同源权限的独立 iframe；腾讯、极验、Turnstile、hCaptcha 和 reCAPTCHA 在登录页及测试区直接使用官方原生组件，需信任供应商脚本，不构成安全隔离边界。
商业服务申请与密钥获取见[商业验证码申请教程](COMMERCIAL.md)。

| 提供商 | 配置字段 | 验证方式 |
| --- | --- | --- |
| 天爱 | CAPTCHA_TYPE=tianai，TIANAI_TYPE；主机启动配置 TIANAI_URL、TIANAI_TOKEN | 官方 Java 1.5.6 matching，见 ../tianai/README.md |
| 腾讯 | CAPTCHA_TYPE=tencent，TENCENT_REGION（cn / intl），TENCENT_APP_ID，TENCENT_APP_SECRET，TENCENT_SECRET_ID，TENCENT_SECRET_KEY | 官方 Node.js SDK DescribeCaptchaResult |
| 极验 | CAPTCHA_TYPE=geetest，GEETEST_ID，GEETEST_KEY | 官方第四代 HTTPS 服务端二次校验，HMAC-SHA256 sign_token |

腾讯官方客户端接入：https://cloud.tencent.com/document/product/1110/36841
腾讯服务端校验：https://cloud.tencent.com/document/api/1110/36926
极验第四代服务端接入：https://docs.geetest.com/gt4/deploy/server

先确认主机恢复权限并备份数据库和密钥。在安全设置保存配置后立即生效，当前会话保留，但其他登录会话撤销。点击「测试已保存验证码」。亦可先只保存密钥，在测试平台下拉框单独选择未启用的平台，验证通过后再启用，避免锁定登录。
完成验证码挑战并点击「测试服务端验证」。测试使用保存版本、绑定当前会话和请求来源，
只可验证一次，不会创建登录会话或改变正在运行的认证策略。
商业验证码未经实际联调可能导致无法重新登录，请先在隔离实例中验收。前端回调成功不等于服务端验证成功。
腾讯和极验必须配置自己的真实应用凭据及域名，实际供应商域名白名单和 iframe 兼容性
需要在真实部署域名上验收。代理部署时腾讯 UserIp 当前取可信的直接连接对端，
不信任客户端可伪造的转发头；请核实供应商对该部署拓扑的要求。

## 多选组合与 Cloudflare Turnstile

CAPTCHA_TYPE 支持逗号分隔的多个提供商，例如 altcha,tianai,turnstile。
安全设置支持多选，空选择保存为 none。旧单选配置及单选登录接口保持兼容。
组合由服务端确定，每个选中提供商都必须验证通过。任何缺项、额外项、失败、过期
或重复提交都拒绝整个登录；失败后重新生成整组挑战。所有验证码通过后，仍须
完成密码及已启用的邮箱/TOTP 验证。建议一般只启用一至两种，避免可用性下降。

Turnstile 配置 TURNSTILE_SITE_KEY、TURNSTILE_SECRET_KEY、TURNSTILE_HOSTNAME
（实际登录域名，不含协议、端口、路径）。官方 Siteverify 必须返回 success=true，
并匹配 hostname、action=login、cdata=本次挑战 ID。密钥仅服务端使用并加密存储。
官方文档：https://developers.cloudflare.com/turnstile/get-started/server-side-validation/

注意：Chromium 实测官方 Turnstile 脚本在 opaque-origin iframe 中读取顶层 URL 时
抛出 SecurityError。启用 Turnstile 后直接渲染官方组件，必须信任官方 Cloudflare 脚本，与常规官方接入一致。
天爱的 opaque-origin 隔离保持不变。腾讯与极验采用官方原生网页组件。
官方 dummy widget + Siteverify 测试可通过，但 dummy 响应不含真实 action/cdata；
因此正式登录配置禁止使用 dummy keys，必须用真实凭据和部署域名验收。

## 二级验证策略

天爱支持 TIANAI_TYPE=SLIDER,ROTATE,CONCAT,WORD_IMAGE_CLICK,POW 中的任意非空子集。
TIANAI_MODE=random（默认）由服务端随机选择一个；all 为每种类型创建独立挑战，
全部验证通过才允许继续。单类型旧配置保持兼容。随机模式不保证每次抽到不同类型，
刷新可能重新抽取；若必须逐项通过，请选择 all。
外层 CAPTCHA_TYPE 仍为所有选中提供商均须通过。

二次身份验证可独立开启邮箱和 TOTP。MFA_MODE=all（默认）要求所有已启用方式，
any 在两者都启用时允许登录者选择任一种。任选模式的邮箱验证码按需发送；
SMTP 失败不影响已启用的 TOTP 路径。仅开启一种时必须通过该方式。
密码和已启用的 CAPTCHA 不受 MFA_MODE 影响。
任选模式的安全性取决于较弱的验证方式，建议高安全部署保留 all。
恢复码仅替代 TOTP，不作为独立第三种验证方式。


## ALTCHA 与 hCaptcha

ALTCHA 使用官方 widget 3.8.0 与 altcha-lib 2.10.0，完全本地部署，
无需密钥申请。服务端保存原始签名挑战，验证客户端计算结果，限制
并发、有效期和一次性使用。工作量证明增加自动化成本，不等于商业风控。

hCaptcha 使用官方组件与 Siteverify，配置 HCAPTCHA_SITE_KEY 和 HCAPTCHA_SECRET_KEY，
密钥不返回浏览器。请使用真实站点密钥并在 hCaptcha 后台配置域名白名单。
服务端校验时提交预期 sitekey，并拒绝错误、重复及过期票据。
hCaptcha 与 Turnstile 直接渲染官方组件，不构成安全隔离边界。
官方文档：https://docs.hcaptcha.com/ 。真实账户与域名需联调。

旧基础 slider 类型及 node-puzzle、@napi-rs/canvas 已删除，不提供兼容迁移。
image 类型采用下述新绘图引擎，默认仍为 none。

## Google reCAPTCHA

Google Cloud reCAPTCHA 使用官方 Enterprise checkbox key 与 v1 CreateAssessment。
配置 RECAPTCHA_PROJECT_ID、RECAPTCHA_SITE_KEY、RECAPTCHA_API_KEY、
RECAPTCHA_HOSTNAME（精确域名）及可选 RECAPTCHA_MIN_SCORE（默认 0.5，0.1 至 1.0）。
Google Cloud 项目启用 reCAPTCHA Enterprise API，建立真实网站 checkbox key，
开启域名限制，API key 限制为该 API（如适用再限制服务器出口 IP）。
不要使用 Google Cloud 的固定测试评分/测试挑战密钥作为正式保护。
后端校验 valid、hostname、（action 必须匹配 LOGIN） 及最低风险评分；API key 只在服务端使用。
额度用尽、服务不可用、低分、缺失评分、重复票据均拒绝登录，不回退旧 SiteVerify。
免费额度每月 10000 次评估（官方按组织累计），超额须开通结算；
不启用结算时超额返回错误。注意新站评分可能需要调优。
直接渲染官方组件不构成安全隔离边界；必须信任 Google 官方脚本。
官方文档：https://docs.cloud.google.com/recaptcha/docs/create-assessment-website
真实凭据与部署域名需完成上线验收。


## 轻量本地字符验证码

CAPTCHA_TYPE=image 启用五位字母数字 PNG，大小写不敏感，排除 I、O、0、1。
使用 captcha-canvas 3.4.0 和固定 skia-canvas 4.0.2，npm override 阻止解析到旧 3.x。
服务端用 crypto.randomInt 生成答案，只传输固定 200×64 的 PNG；
不接受外部图片、字体、URL 或用户绘制参数。复用一次性、120 秒、来源绑定、
生成限流与并发限制。渲染失败返回 503，不绕过验证。
可与其他提供商组合；这只是基础防护，不能替代强密码、TOTP 或商业风控。
需要对应平台的 @skia-canvas 二进制可选依赖和可用系统字体；
目前实际验证 Linux x64 glibc，其他平台需验收。


## 邮箱、TOTP 与会话

先配置 ENABLE_AUTH=1 和独立 SERVER_PASS；启用 PLUS_SECURITY_DIR 可管理保存的安全策略。
邮箱验证使用 ENABLE_EMAIL_2FA=1、SMTP_HOST、SMTP_PORT（默认 587，STARTTLS；465 为隐式 TLS）、
SMTP_USER、SMTP_PASS（按服务器要求）、SMTP_FROM 和 AUTH_EMAIL（固定管理员地址）。
TOTP 使用 ENABLE_TOTP=1 和至少 20 字节随机数据的 Base32 TOTP_SECRET，可在后台生成二维码并完成绑定；
手动生成可在本机运行：

```bash
python3 -c 'import base64,secrets; print(base64.b32encode(secrets.token_bytes(20)).decode())'
```

密钥不得分享或提交。身份验证器参数为 SHA-1、6 位、30 秒；恢复码仅可使用一次。
二次验证挑战有效 5 分钟，最多尝试 5 次；每实例每分钟最多发一封验证码邮件。
人机验证码不是第二身份因素；会话空闲 30 分钟或累计 12 小时失效，退出和重启同样撤销会话。
Cookie 为 HttpOnly、SameSite=Strict，HTTPS 下启用 Secure；后台操作只要求有效管理员会话及合法请求来源，无须重复登录验证。
挑战和限流记录位于内存，反向代理可能共享限流桶。设置数据库与 settings.key 必须配套备份。
紧急恢复方式详见[商业验证码申请教程](COMMERCIAL.md)。


## 邮箱绑定与即时生效

首次启用、重新启用邮箱二次验证，或修改已启用邮箱的 SMTP / 收件人配置时，使用当前待保存配置发送六位绑定验证码。有效期五分钟，每分钟最多发送一次，最多五次校验。验证码绑定当前登录会话、来源、对端地址、配置版本和邮件配置；修改邮件配置后需重新发码。服务器校验正确才允许保存。普通 SMTP 测试邮件不能作为绑定证明。

保存事务成功后立即切换服务端策略，旧登录挑战失效，其他会话撤销，发起保存的会话保留。有效管理员会话内可直接保存、测试及管理凭据；会话失效后须正常登录。原有已启用邮箱不会被升级过程自动关闭；修改或重新启用时执行新绑定流程。恢复旧配置不能绕过邮箱验证要求。

## 登录 IP 白名单

可选功能，默认关闭。可信白名单地址仅需密码，其余地址仍执行原验证码与二次验证策略。主机可信 IP 来源、反向代理与安全配置见[独立说明](../security/IP-WHITELIST.md)。

## 验证码界面

登录页直接展示字符图片、ALTCHA、天爱及嵌入式平台原生组件；腾讯直接显示官方嵌入式挑战，极验使用官方 popup 模式显示原生验证入口。成功登录后若曾加载嵌入式商业 SDK，则重新加载页面，结束登录页脚本生命周期。后台独立测试仍需完成服务端核验。所有服务端校验、票据时限、组合策略、重放限制保持不变。

## 登录前即时核验

正式登录页面中，输入完整字符或完成任一官方组件后，立即向服务端提交对应验证数据。只有实际服务端返回成功才显示「验证成功」，多种组合全部通过后才允许登录。失败或过期需刷新挑战。登录请求携带独立的 256 位随机一次性核验凭证，而不是再次提交第三方票据；凭证绑定原挑战、来源及连接对端，实际核验批次有效期为两分钟，策略切换后失效。密码及已启用的二次身份验证仍必须完成。旧 API 客户端及后台独立测试仍可提交完整验证码数据，由服务端执行全部核验，不接受客户端自行声明成功。


## 刷新和资源保护

正式登录页的字符验证码需要手动点击「验证」，不根据输入长度自动发起请求。服务端严格验证五个字符；长度或内容错误会消耗当前挑战。正常挑战期间不可刷新图片；失败或过期后允许重新获取，若只是供应商脚本加载失败，则重试时复用未过期的服务端挑战。刷新页面会通过短时 HttpOnly 浏览器标识复用原挑战及已经确认的进度，不消耗额外生成资源；清除浏览器标识也不能突破对端和全局限流。每个连接对端每分钟最多生成 8 批挑战，全局每分钟最多生成 60 批，同时最多生成 4 批。共享代理出口可能共享额度。供应商自身的公开组件、配额及重试策略仍由供应商控制。

腾讯根据账号所属站点使用官方动态 TJCaptcha.js 或 TJNCaptcha-global.js 在真实文档唤起嵌入式挑战，不再使用 opaque-origin 沙箱；与其他直接渲染的商业组件一样，需要信任供应商脚本，登录成功后重载页面。仍拒绝容灾票据和服务端验证失败的票据。后台测试不启用该平台为登录策略。

### 字符复杂度及原生组件

字符验证码保留五位，增加随机旋转、多色、倾斜及干扰字符，服务端仍使用原图对应的答案验证。Google 仅支持 Website · Checkbox 密钥；创建时展开额外设置，打开 Will you use challenges?，不要使用 Website · Score。腾讯使用官方 embed，极验使用官方 popup。第三方脚本直接运行在页面上，需信任官方来源；登录后重载页面。

## 等待控件与挑战有效期

正式登录页仅使用商业验证码时，等待控件不执行本地两分钟过期倒计时；服务器使用最长30分钟、容量受限且可淘汰的等待描述，未提交证明不执行票据核验。第一次提交证明后开启两分钟核验批次；供应商实际挑战和票据有效期始终由供应商执行。长时间等待导致描述被清理时，下一次验证自动加载新组件，不自动消耗旧票据。字符、ALTCHA、天爱从生成时开始分别计时，不能延长实际挑战有效期；组合的每项独立计时。Cloudflare 等供应商可能在组件渲染后自行发起检测，项目不能保证等到点击才产生所有第三方请求。主题切换使用全新原生挂载节点，不复用已注册的 DOM 容器。Google 评估失败日志仅记录固定错误类别和 HTTP 状态，不输出密钥、票据或原始响应。

### 多验证码独立重试

正式登录页同时启用多个验证码时，各项分别核验。单项服务端拒绝或组件加载失败时，仅该项显示重试入口；其他项的挑战和已核验状态保持不变。重试只替换对应的未通过挑战，旧挑战标识不能再次核验；每次重新生成仍计入原有的每连接对端及全局生成限流。全部通过后才会签发一次性登录凭证。组合批次最长30分钟；本地挑战分别计时2分钟，商业等待控件不启动整组倒计时。每项通过后独立保留5分钟，过期只重试该项。最终一次性凭证最长2分钟且不得超过任何已核验项的剩余有效期；整批过期、策略改变或登录凭证被消耗后需重新开始。后台独立测试保留原先的整组核验方式。

### 天爱按需加载

正式登录页的天爱验证使用「点击进行验证」等待入口，首次挑战响应不调用 Java 生成接口，也不启动天爱两分钟有效期。点击后按服务器选定的子类型生成真实挑战，沿用原有生成限流、私有 Java 服务和独立挑战核验；单独启用或组合启用时均支持，全部子类型模式分别启动。等待批次最长30分钟，过期后重新获取等待入口；实际挑战从生成后计时2分钟。后台测试仍采用原有立即生成方式。
