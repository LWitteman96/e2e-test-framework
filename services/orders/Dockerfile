FROM oven/bun:1.3.11-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY migrations ./migrations
COPY src ./src
USER bun
EXPOSE 3002
CMD ["bun", "src/index.ts"]
