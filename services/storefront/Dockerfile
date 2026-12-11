# The packages are plain JavaScript, so they're installed on the machine that
# builds and copied into the image for any platform.
FROM --platform=$BUILDPLATFORM oven/bun:1.3.11-alpine AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.3.11-alpine
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
# Bun reads the JSX settings from tsconfig.json at runtime.
COPY package.json tsconfig.json ./
COPY src ./src
USER bun
EXPOSE 3000
# Not `bun run start`: bun itself has to be the process that gets SIGTERM.
CMD ["bun", "src/index.ts"]
