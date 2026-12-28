# Production container image for Soheil Viral Clipper Studio
# Includes permanent system-level ffmpeg/ffprobe, python3, Persian fonts, and official yt-dlp.
# Build & deploy on any Docker / Cloud Run / VPS / Railway / Fly.io host:
#   docker build -t soheil-clipper .
#   docker run --rm -p 3000:3000 --env-file .env soheil-clipper

FROM node:22-bookworm-slim AS base

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    PORT=3000 \
    PATH="/usr/local/bin:/usr/bin:/bin:${PATH}"

# Install ffmpeg (with ffprobe), python3 (runtime for yt-dlp), curl, ca-certificates, and Persian fonts for sharp/librsvg overlays
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg \
      python3 \
      ca-certificates \
      curl \
      fonts-noto-core \
      fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# Install official yt-dlp release binary permanently into /usr/local/bin (in PATH for Node)
RUN curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
    && chmod a+rx /usr/local/bin/yt-dlp \
    && ffmpeg -version | head -n 1 \
    && ffprobe -version | head -n 1 \
    && yt-dlp --version

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .

# Build Vite frontend bundle into dist/
RUN npm run build

# Ensure runtime storage directory exists
RUN mkdir -p /app/.studio-data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

CMD ["npm", "run", "start"]
