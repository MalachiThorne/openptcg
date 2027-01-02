# Everything is prepared here, so the final image needs no commands of its own and can be built for any processor.
FROM --platform=$BUILDPLATFORM node:24-alpine AS files
# "later" leaves the card data out and downloads it on first start. The published image does that, because the data has no license file.
ARG CARD_DATA=now
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY mapping ./mapping
COPY extra ./extra
COPY imported ./imported
COPY corrections ./corrections
COPY rules ./rules
RUN mkdir data prices && if [ "$CARD_DATA" = now ]; then node scripts/fetch-data.ts; fi

FROM node:24-alpine AS node

# Only Node itself. Its usual image also brings npm and yarn, which the server never uses, and their security holes with them.
FROM alpine:3.25
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /usr/lib/
COPY --from=node /etc/passwd /etc/group /etc/
ARG VERSION=dev
LABEL org.opencontainers.image.source=https://github.com/MalachiThorne/openptcg org.opencontainers.image.licenses=MIT
WORKDIR /app
COPY --from=files --chown=node:node /app ./
USER node
# METRICS_HOST lets a published port reach the numbers about use. Without -p or ports they stay inside Docker.
ENV PORT=3000 PRICES_DIR=/app/prices METRICS_HOST=0.0.0.0 VERSION=$VERSION
EXPOSE 3000
HEALTHCHECK --start-period=60s CMD wget -qO- "http://localhost:$PORT/health" || exit 1
CMD ["node", "scripts/start.ts"]
