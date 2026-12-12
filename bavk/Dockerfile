FROM oven/bun:1-debian

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY . .

RUN mkdir -p /app/uploads/video /app/uploads/audio /app/uploads/image /app/uploads/studio-layers

ENV NODE_ENV=production \
    BAVK_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001

EXPOSE 3001

CMD ["bun", "run", "start"]
