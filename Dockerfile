# The whole app in one image: the API under /api and the built web app at /.
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @lumbung/shared build \
 && pnpm --filter @lumbung/web build \
 && pnpm --filter @lumbung/api build \
 && pnpm --filter @lumbung/api deploy --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production WEB_DIR=/app/web
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/drizzle ./drizzle
COPY --from=build /repo/apps/web/dist ./web
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=60s CMD wget -qO- "http://localhost:${PORT:-3000}/api/health" || exit 1
CMD ["sh", "-c", "node dist/db/migrate-cli.js && node dist/demo/demo-cli.js && exec node dist/main.js"]
