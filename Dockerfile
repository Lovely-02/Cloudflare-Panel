FROM rust:1.99-alpine AS backend
WORKDIR /src
RUN apk add --no-cache build-base nodejs npm
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --no-audit --no-fund
COPY web/index.html web/tsconfig.json web/vite.config.ts web/favicon.ico ./web/
COPY web/src ./web/src
COPY Cargo.toml Cargo.lock build.rs config.example.toml ./
COPY src ./src
RUN cargo build --locked --release

FROM alpine:3.24
WORKDIR /app
RUN mkdir -p /config
COPY --from=backend /src/target/release/cloudflare-panel /app/cloudflare-panel
EXPOSE 9876
ENTRYPOINT ["/app/cloudflare-panel"]
CMD ["/config/config.toml", "/config/cloudflare.key"]
