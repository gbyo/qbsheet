# The QBSheet Live service. Build from the top of the repository:
#   docker build -f deploy/live/Dockerfile -t qbsheet-live .
FROM node:24-slim AS build
WORKDIR /build
COPY apps/qblive-backend-cloudflare/package.json apps/qblive-backend-cloudflare/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/qblive-backend-cloudflare/src ./src
RUN npm run bundle

# Its storage on a local disk is marked experimental, so read the notes in README.md before changing this.
FROM docker.io/cloudflare/workerd:1.20261229.1
COPY --from=build /build/dist/index.js /app/index.js
COPY deploy/live/wrangler.json /app/wrangler.json
EXPOSE 8787
# The image starts workerd as a user without privileges. It listens on 8787.
CMD ["--data-dir=/data"]
