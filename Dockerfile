FROM node:22-bookworm-slim AS build
WORKDIR /portal
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY filehub/package*.json ./filehub/
RUN npm --prefix filehub ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm --prefix filehub run processors:prepare && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /portal
ENV HOST=0.0.0.0 PORT=4310 NODE_ENV=production
COPY --from=build /portal/node_modules ./node_modules
COPY --from=build /portal/package.json ./
COPY --from=build /portal/dist ./dist
COPY --from=build /portal/apps/api/migrations ./apps/api/migrations
USER node
EXPOSE 4310
CMD ["node", "dist/api/server.js"]
