FROM node:24-bookworm-slim AS frontend
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/index.html web/main.jsx web/style.css web/favicon.ico ./
RUN npm run build

FROM rust:1.99-bookworm AS backend
WORKDIR /src
COPY Cargo.toml Cargo.lock config.example.toml ./
COPY src ./src
COPY --from=frontend /web/dist ./web/dist
RUN cargo build --locked --release

FROM debian:bookworm-slim
WORKDIR /app
RUN mkdir -p /config
COPY --from=backend /src/target/release/ddns-rs /app/ddns-rs
EXPOSE 9876
ENTRYPOINT ["/app/ddns-rs"]
CMD ["/config/config.toml", "/config/cloudflare.key"]
