FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY mapping ./mapping
COPY extra ./extra
COPY imported ./imported
COPY corrections ./corrections
RUN node scripts/fetch-data.ts && mkdir prices && chown node:node prices
USER node
ENV PORT=3000 PRICES_DIR=/app/prices
EXPOSE 3000
HEALTHCHECK CMD wget -qO- http://localhost:3000/health || exit 1
CMD ["node", "src/server.ts"]
