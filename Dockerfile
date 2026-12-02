# Murmuration: one image with the Rust server and the built web app.

FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM rust:1-bookworm AS server
RUN apt-get update && apt-get install -y --no-install-recommends cmake clang && rm -rf /var/lib/apt/lists/*
WORKDIR /server
COPY server/Cargo.toml server/Cargo.lock ./
COPY server/src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 murmuration
COPY --from=server /server/target/release/murmuration-server /usr/local/bin/murmuration-server
COPY --from=web /web/dist /app/web
ENV BIND=0.0.0.0 PORT=8080 STATIC_DIR=/app/web RUST_LOG=murmuration_server=info
USER murmuration
EXPOSE 8080
CMD ["murmuration-server"]
