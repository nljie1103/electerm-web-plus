# Embedded Tianai CAPTCHA

[简体中文](README.md)

The standard Plus Docker build includes Java 21 and a Tianai 1.5.6 service JAR built from the pinned Maven dependencies. Deploy Plus normally, then test and enable Tianai in Login Security. No second container, public port, or manually generated token is needed. Java starts lazily when used, listens only on loopback with an ephemeral port and random process token, and is stopped with the main process. A crashed service is restarted on a subsequent challenge after a short cooldown. Old challenges are not valid after restart. Saving an enabled embedded policy requires a successful service startup first.

For source installations, install Java 21 and Maven 3.9+, run `npm run setup:tianai`, then start Plus normally. If the runtime is unavailable, enabling Tianai fails rather than bypassing verification. Java uses a 192 MiB maximum heap; actual process memory is higher.

Existing externally managed services remain supported. Setting either TIANAI_URL or TIANAI_TOKEN selects external mode; invalid external configuration does not fall back to embedded mode. To migrate, remove both variables and restart once. Ordinary security settings take effect immediately. See the [Chinese guide](README.md) for external service setup and SDK licensing.
