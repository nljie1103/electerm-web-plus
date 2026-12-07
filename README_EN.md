<div align="center">

# Electerm Web Plus

**An optional security layer for browser-based remote access.**

An independent derivative of Electerm Web for personal self-hosting and remote administration.
Keep the upstream terminal and file-management experience while choosing additional login protections.

[![Upstream](https://img.shields.io/badge/Electerm_Web-6.3.6-4263eb?style=for-the-badge)](https://github.com/electerm/electerm-web) [![Node.js](https://img.shields.io/badge/Node.js-24+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![License](https://img.shields.io/badge/License-MIT-64748b?style=for-the-badge)](LICENSE)

[简体中文](README.md) · **English**

[Quick start](#quick-start) · [Commercial CAPTCHA guide (Chinese)](plus/captcha/COMMERCIAL.md) · [Roadmap](plus/ROADMAP.md)

</div>

---

## ✨ Features

| Feature | Description |
|:---|:---|
| 🖥️ **Remote access** | Inherits upstream SSH, SFTP, FTP, Telnet, serial, RDP, VNC and SPICE capabilities |
| 🗂️ **Connection management** | Bookmarks, sessions, commands, file management and themes |
| 🛡️ **Login protection** | Eight optional CAPTCHA providers, including self-hosted and commercial options, with combined verification and a trusted IP whitelist |
| 🔐 **Two-factor authentication** | Email codes, TOTP authenticators, QR enrollment and single-use recovery codes |
| ⚙️ **Security settings** | With security storage enabled, manage verification policy, test settings and restore the previous revision |
| 🧾 **Sessions and auditing** | Server-side cookie sessions, idle and absolute expiry, authenticated administration, and security auditing |

> **Development preview (v6.3.6-plus.73):** Single-user mode is the default; optional multi-user accounts and bookmark permissions are available. Members can use the /member compatibility workspace or /member/native upstream renderer preview. Native SFTP, AI, advanced bookmark settings and native bookmark creation/deletion are not fully integrated. Official commercial SDKs remain the default; isolated management tests are experimental and optional, with no additional container required by default. Live provider verification, cross-architecture deployments and complete acceptance remain pending. This is not an official Electerm distribution. Development prereleases are available; no stable Plus Release is available; source-based Docker deployment is documented in [Production deployment](plus/PRODUCTION.md).

---

## 💻 Requirements

| Item | Requirement |
|:---|:---|
| Runtime | Node.js 24 or later, npm, Git |
| Build tools | Python 3, make, C/C++ compiler |
| Graphics | Matching Skia Canvas native binary and system fonts |
| Optional services | Tianai included in Docker; Java 21 and Maven for source installations; SMTP for email verification |

Installation, focused tests and the production frontend build have been verified in a Linux AMD64/glibc container. Other platforms, ARM64 and musl require acceptance testing.

---

<a id="quick-start"></a>

## 🚀 Quick start

### One-command Docker installation (recommended)

On Linux with Git, Docker Engine, Compose 2.24+ and OpenSSL:

```bash
git clone --depth 1 --branch v6.3.6-plus.73 https://github.com/nljie1103/electerm-web-plus.git && cd electerm-web-plus && bash plus/install.sh
```

Builds from the pinned release, generates a strong administrator password in a private .env file, starts one application container and waits for health. Access host loopback at 127.0.0.1:5577 locally or over SSH forwarding. For public HTTPS, configure a reverse proxy and PUBLIC_ORIGIN; see [production deployment](plus/PRODUCTION.md). Existing .env is preserved; cold-backup the full volume before upgrading. The first build requires network access and build resources.

**Visual settings:** Login Security manages CAPTCHA, SMTP, TOTP, allowlists, login protection and member capacity. Deployment and environment shows allowlisted startup settings without revealing secrets. See [environment variable reference](plus/ENVIRONMENT.md) and [.sample.env](.sample.env).


> **Security:** Leaving `ENABLE_AUTH` unset or empty allows anonymous access; any nonempty value enables password authentication. Configure a unique strong password first. Remote access requires HTTPS, a pinned `PUBLIC_ORIGIN`, restricted backend access, and preferably disabled local terminals. Never expose a development machine's terminal directly.

Linux (Debian/Ubuntu, Bash) source installation; the public source can be cloned directly. Installation and build commands follow the verified container build procedure; the complete host procedure below has not been independently retested.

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

Create a private configuration before first startup. For new installations only; do not overwrite an existing configuration.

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

Open **http://127.0.0.1:5577** and sign in with the generated `SERVER_PASS` in your local `.env`. CAPTCHA and two-factor authentication are off by default and can be enabled as needed.

---

## 📘 Documentation

| Guide | Contents |
|:---|:---|
| 📖 [Commercial CAPTCHA setup](plus/captcha/COMMERCIAL.md) | Five providers, registration, credentials and setup (Chinese) |
| 🌐 [Login IP whitelist](plus/security/IP-WHITELIST.md) | Trusted IP source and password-only exceptions (Chinese) |
| 🔑 [Login verification](plus/captcha/README.md) | CAPTCHA, combinations, email/TOTP, verification and recovery (Chinese) |
| 🧩 [Tianai deployment](plus/tianai/README.md) | Official Java service and browser SDK (Chinese) |
| ⚙️ [Environment example](.sample.env) | Bootstrap parameters and configuration fields |
| 🧭 [Roadmap](plus/ROADMAP.md) | Implementation history, verification scope and pending work |

---

## 💾 Data and security

| Data | Location and retention |
|:---|:---|
| Application data | `DB_PATH`, default `data/`; SQLite databases in its `sqlite/` subdirectory |
| Security settings | `settings.sqlite` and `settings.key` in `PLUS_SECURITY_DIR`; settings encrypted with AES-256-GCM |
| Sessions and challenges | In memory; CAPTCHA 120 seconds, second-factor challenge 5 minutes, session idle 30 minutes or absolute lifetime 12 hours |

Saved verification settings take effect on the next login without a restart. A valid administrator session is sufficient for settings, tests and credential management without repeated login verification. Enabling or changing email verification requires confirmation of a code actually sent to the configured recipient. Stop the service and back up the databases, `.env` and the complete security settings directory before upgrading. **Keep the matching key and database together.** Never commit backups or secrets. Encryption cannot protect against an attacker who controls the service account and can read the key.

Public deployment requires separate acceptance testing. Run a single instance; provider failures do not silently bypass verification. For old NeDB data, follow the [upstream migration documentation](https://github.com/electerm/electerm-web) before importing.

---

## 🧪 Development and verification

```bash
node --test plus/tests/*.test.js test/unit/browser-auth.test.js
npm run test3
```

The first command runs focused Plus and authentication regression tests; the second runs upstream unit tests. Focused tests and production builds have passed in an isolated Linux container; complete acceptance testing and automated releases remain in development.

---

## 📄 License and acknowledgments

An independent derivative of [electerm/electerm-web](https://github.com/electerm/electerm-web), retaining **ZHAO Xudong**'s copyright notice and the [MIT license](LICENSE). Third-party components retain their own licenses, including the bundled Tianai SDK.

Thanks to Electerm and the open-source contributors. Report issues in [this repository](https://github.com/nljie1103/electerm-web-plus/issues).

<div align="center">

[Upstream](https://github.com/electerm/electerm-web) · [Roadmap](plus/ROADMAP.md) · [简体中文](README.md)

</div>

### Login failure protection and upstream upgrade

Optional IP bans and global login pauses are disabled by default; existing backoff remains active. Defaults are 10 failed logins per source within 300 seconds (900-second ban) and 50 failures across sources within 60 seconds (60-second pause). Administrators and members share actual failed-login counters. Independent CAPTCHA retries retain separate limits. Triggering a ban does not proactively disconnect established sessions. Counters are process-local and reset on restart. Global pauses can deny access to legitimate users; retain host recovery access.

Based on upstream 6.3.6, with the native Plus login security and user management retained. An external administrator login extension cannot be combined with built-in Plus CAPTCHA, MFA or IP allowlisting: conflicts are rejected rather than silently weakening authentication. Member login continues to use the Plus policy. See [development history](plus/ROADMAP.md) and the [upstream documentation](https://docs.electerm.org/).

The native Login Security console now provides six navigation categories, a saved-policy overview, unified confirmation dialogs, and shared unsaved drafts across categories.
