FROM node:24-bookworm-slim AS frontend
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/index.html web/tsconfig.json web/vite.config.ts web/favicon.ico ./
COPY web/src ./src
RUN npm run build

FROM rust:1.99-alpine AS backend
WORKDIR /src
RUN apk add --no-cache build-base
COPY Cargo.toml Cargo.lock config.example.toml ./
COPY src ./src
COPY --from=frontend /web/dist ./web/dist
RUN cargo build --locked --release

FROM alpine:3.24
WORKDIR /app
RUN mkdir -p /config
COPY --from=backend /src/target/release/cloudflare-panel /app/cloudflare-panel
EXPOSE 9876
ENTRYPOINT ["/app/cloudflare-panel"]
CMD ["/config/config.toml", "/config/cloudflare.key"]
