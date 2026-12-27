FROM node:24-bookworm-slim AS build
WORKDIR /src

COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci --no-audit --no-fund

COPY backend/tsconfig.json backend/
COPY backend/src backend/src
RUN cd backend && npm run build

COPY desktop/package.json desktop/package-lock.json desktop/
RUN cd desktop && npm ci --no-audit --no-fund

COPY desktop/index.html desktop/tsconfig.json desktop/vite.config.ts desktop/
COPY desktop/src desktop/src
COPY desktop/public desktop/public
RUN cd desktop && VITE_APPFACTORY_WEB=1 npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOME=/home/appfactory \
    WEB_HOST=127.0.0.1 \
    WEB_PORT=8088 \
    APPFACTORY_PORT=4781

WORKDIR /app
COPY backend/package.json backend/package-lock.json /app/backend/
RUN cd /app/backend && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /src/backend/dist /app/backend/dist
COPY --from=build /src/desktop/dist /app/desktop
COPY templates /app/templates
COPY docker/web-server.mjs /app/web-server.mjs
COPY docker/entrypoint.sh /app/entrypoint.sh
RUN chmod 0755 /app/entrypoint.sh \
    && mkdir -p /home/appfactory/.config/appfactory /home/appfactory/.local/share/appfactory \
    && chown -R 1000:1000 /home/appfactory /app

USER 1000:1000
EXPOSE 8088
ENTRYPOINT ["/app/entrypoint.sh"]
