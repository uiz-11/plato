# Spike: peak memory of Next + headless Chromium running the display check in a 1 GB container.
FROM node:24-bookworm-slim
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
RUN npx playwright install --with-deps --only-shell chromium
COPY . .
RUN npm run build
ENV PLATO_CONTENT_DIR=/app/e2e/fixtures/content
COPY spikes/chromium/run.sh /run.sh
CMD ["sh", "/run.sh"]
