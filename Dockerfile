# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24.23.0-bookworm-slim
FROM maven:3.9-eclipse-temurin-21 AS tianai-build
WORKDIR /tianai
COPY plus/tianai/pom.xml ./
COPY plus/tianai/src ./src
RUN mvn -B -DskipTests package

FROM eclipse-temurin:21-jre-jammy AS java-runtime

FROM ${NODE_IMAGE} AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 make g++ fontconfig fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund && npm rebuild node-pty @serialport/bindings-cpp
COPY build ./build
COPY src ./src
COPY plus ./plus
COPY --from=tianai-build /tianai/target/tianai-service-1.0.0.jar ./plus/tianai/target/tianai-service-1.0.0.jar
RUN node build/bin/install.js && npm run vite-build && node build/bin/copy.js && npm prune --omit=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund

FROM ${NODE_IMAGE} AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates fontconfig fonts-dejavu-core openssh-client libfreetype6 libstdc++6 zlib1g && rm -rf /var/lib/apt/lists/* && install -d -m 700 -o node -g node /state /state/db /state/security /state/ssh /state/home
COPY --from=java-runtime /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk
ENV PATH=/opt/java/openjdk/bin:$PATH
WORKDIR /app
COPY --chown=node:node --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node --from=build /app/src/app ./src/app
COPY --chown=node:node --from=build /app/plus ./plus
COPY --chown=node:node package.json package-lock.json ./
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5577 ENABLE_AUTH=1 DISABLE_LOCAL_TERMINAL=1 DB_PATH=/state/db PLUS_SECURITY_DIR=/state/security PLUS_KNOWN_HOSTS_PATH=/state/ssh/known_hosts PLUS_BOOKMARK_ENCRYPTION=1 HOME=/state/home
USER node
VOLUME ["/state"]
EXPOSE 5577
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "src/app/app.js"]
