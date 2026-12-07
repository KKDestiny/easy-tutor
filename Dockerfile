# ---------- 1. 构建前端 ----------
FROM node:22-alpine AS web
ARG NPM_REGISTRY=https://registry.npmjs.org
WORKDIR /app/web
COPY web/package*.json ./
RUN npm config set registry $NPM_REGISTRY
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---------- 2. 运行时(Express + node:sqlite) ----------
FROM node:22-alpine
ARG NPM_REGISTRY=https://registry.npmjs.org
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    TZ=Asia/Shanghai \
    NODE_OPTIONS=--experimental-sqlite

# 媒体库智能下载依赖：yt-dlp 解析网页视频（B 站等），ffmpeg 处理音视频分离流与转码
RUN apk add --no-cache yt-dlp ffmpeg tesseract-ocr tesseract-ocr-data-chi_sim tesseract-ocr-data-eng poppler-utils
COPY deploy/tz/Asia/Shanghai /usr/share/zoneinfo/Asia/Shanghai
COPY deploy/tz/Asia/Shanghai /etc/localtime
RUN echo Asia/Shanghai > /etc/timezone

COPY server/package*.json ./server/
RUN npm config set registry $NPM_REGISTRY && cd server && npm ci --omit=dev --no-audit --no-fund

COPY server/ ./server/
COPY --from=web /app/web/dist ./web/dist
# Apache-2.0 / AGPL-3.0 notices must travel with the distributed image.
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY licenses ./licenses

RUN mkdir -p /data \
 && addgroup -S app && adduser -S app -G app \
 && chown -R app:app /app /data

USER app
VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/src/index.js"]
