FROM oven/bun:1.3.11-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && rm -rf /root/.bun/install/cache
COPY migrations ./migrations
COPY src ./src
USER bun
EXPOSE 3003
CMD ["bun", "src/index.ts"]
