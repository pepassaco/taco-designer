# Static site: everything (fitting, engraving, STL) runs in the visitor's browser,
# so the final image is only nginx and files. No Python, no gunicorn.
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY build.mjs LICENSE ./
COPY web ./web
COPY tests ./tests
COPY examples/3D_scan.3mf ./examples/
# A build whose geometry tests fail never becomes an image.
RUN npm test && npm run build

# Runs as an unprivileged user (uid 101) and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:8080/health || exit 1
