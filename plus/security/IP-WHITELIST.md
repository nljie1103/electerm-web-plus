# 登录 IP 白名单

[返回首页](../../README.md) · [登录验证配置](../captcha/README.md)

默认关闭。启用后仅对服务器确认命中的 IP 跳过全部人机验证码和邮箱/TOTP 二次验证，**登录密码仍然必填**。其他请求保持原登录策略。管理员与普通用户共用该策略；普通用户仍须输入自己的用户名及密码。白名单不是拒绝非名单 IP 访问的防火墙规则。首次绑定或更换邮箱与 TOTP 仍需要新验证码；后台验证码测试不会被白名单绕过。

支持 IPv4、IPv6、CIDR，逗号分隔，最多 128 条、4096 字符；禁止 /0。IPv4 映射 IPv6 地址归一为 IPv4。优先使用单个固定地址，不建议共享出口、动态分配地址或大范围网段。拥有同一公网出口的其他人也可能获得免验证码待遇。

## 主机可信 IP 来源（必须先配置）

默认 `PLUS_LOGIN_IP_SOURCE=disabled`，此时可保存名单，不能启用。以下两个模式必须由服务器管理员在启动环境中设置，不能通过网页修改。

### 直接连接

仅当 Node.js socket 的对端就是实际访问客户端、没有 NAT/共享代理把所有访客转换为同一地址时使用：

```dotenv
PLUS_LOGIN_IP_SOURCE=direct
```

任何常见转发 IP 请求头存在时均拒绝免验证。不要用于 Docker 端口代理、CDN、负载均衡器或隧道，除非已经确认 socket 保留真实独立客户端地址。

### 可信反向代理

只支持明确的、由你控制的最后一层代理。后端端口必须限制为仅这些代理可访问；禁止通过其他路径绕过代理。填写代理实际连接后端时的单个 IP（或逗号分隔的多个精确 IP，不支持代理 CIDR）。

```dotenv
PLUS_LOGIN_IP_SOURCE=trusted-proxy
PLUS_TRUSTED_PROXY_IPS=10.0.0.2
```

Nginx 示例（直接面向客户端的 Nginx，示例 IP 须替换为实际代理地址）：

```nginx
location / {
    proxy_pass http://electerm_backend;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_http_version 1.1;
}
```

关键是代理必须**覆盖** X-Forwarded-For，而不是拼接客户端提交的值。后端只接受来自精确可信对端的唯一单值 IP，不接受重复头、多级列表、端口、其他 IP 头或把代理自己的地址作为客户端地址。若 Nginx 之前还有 CDN，必须先在 Nginx 安全配置该 CDN 的真实来源 IP 恢复及入口限制；不能直接使用客户端可伪造的头。端口穿透服务若无法确认覆盖规则和独立真实来源，保持 disabled。

## 后台使用

主机配置可信来源后重启一次，再打开「登录安全 → 登录 IP 白名单」：
1. 确认“当前可信 IP”与实际客户端地址一致。
2. 点击“添加当前 IP”或手动输入地址/网段。
3. 开启白名单，保存即可即时生效。随后用独立浏览器验证白名单内仍需密码、名单外仍需全部原验证。
4. 关闭或移除名单后立即停止免验证；通过名单创建的会话绑定原客户端 IP，IP 变化或名单被撤销时失效。其他会话按既有安全策略撤销。

安全审计包含 `login-whitelist-success` 事件；不保存原始 IP 至该审计记录。配置文件及环境变量仅在可信主机修改。密码强度、限流、Cookie 期限及跨站防护保持不变。
