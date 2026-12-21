FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DISPLAY=:99
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV FICBOOK_USER_DATA_DIR=/app/.ficbook-profile
ENV FICBOOK_HEADLESS=false

COPY package.json package-lock.json ./

RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    xvfb \
    x11vnc \
    novnc \
    websockify \
    openbox \
    xauth \
    x11-utils \
    dbus-x11 \
    ca-certificates \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

RUN npm ci && npx patchright install --with-deps chrome

RUN mkdir -p /app/.ficbook-profile \
    && chown -R node:node /app/.ficbook-profile /ms-playwright

COPY --chown=node:node src ./src
COPY --chown=node:node entrypoint.sh ./entrypoint.sh

# Normalize the shell script as root because sed -i creates a temporary file
# in /app, which is not writable by the unprivileged node user.
RUN sed -i 's/\r$//' ./entrypoint.sh && chmod +x ./entrypoint.sh

USER node

EXPOSE 3000 6080

CMD ["./entrypoint.sh"]