# 验证码接入与验收

登录保护启用后，在环境变量或登录安全设置中选择验证码类型。默认保留原版行为。
所有启用的验证码均须由服务端验证通过；供应商不可用、票据错误或重复使用时拒绝登录。
第三方脚本运行在不具备同源权限的独立 iframe 内，不接触终端、登录密码或密钥。

| 提供商 | 配置字段 | 验证方式 |
| --- | --- | --- |
| 天爱 | CAPTCHA_TYPE=tianai，TIANAI_TYPE；主机启动配置 TIANAI_URL、TIANAI_TOKEN | 官方 Java 1.5.6 matching，见 ../tianai/README.md |
| 腾讯 | CAPTCHA_TYPE=tencent，TENCENT_APP_ID，TENCENT_APP_SECRET，TENCENT_SECRET_ID，TENCENT_SECRET_KEY | 官方 Node.js SDK DescribeCaptchaResult |
| 极验 | CAPTCHA_TYPE=geetest，GEETEST_ID，GEETEST_KEY | 官方第四代 HTTPS 服务端二次校验，HMAC-SHA256 sign_token |

腾讯官方客户端接入：https://cloud.tencent.com/document/product/1110/36841
腾讯服务端校验：https://cloud.tencent.com/document/api/1110/36926
极验第四代服务端接入：https://docs.geetest.com/gt4/deploy/server

先在安全设置保存配置，再完整重新登录一次，在两分钟内点击「测试已保存验证码」。
完成验证码挑战并点击「测试服务端验证」。测试使用保存版本、绑定当前会话和请求来源，
只可验证一次，不会创建登录会话或改变正在运行的认证策略。
测试通过后才建议重启；保留主机恢复方式。前端回调成功不等于服务端验证成功。
腾讯和极验必须配置自己的真实应用凭据及域名，实际供应商域名白名单和 iframe 兼容性
需要在真实部署域名上验收。代理部署时腾讯 UserIp 当前取可信的直接连接对端，
不信任客户端可伪造的转发头；请核实供应商对该部署拓扑的要求。
