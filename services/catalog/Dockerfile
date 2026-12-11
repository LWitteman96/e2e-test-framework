FROM oven/bun:1.3.11-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src src
COPY migrations migrations
USER bun
EXPOSE 3001
# Not `bun run start`: bun itself has to be the process that gets SIGTERM.
CMD ["bun", "src/index.ts"]
