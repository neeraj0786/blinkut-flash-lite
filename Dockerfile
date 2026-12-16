FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src src
RUN mkdir -p /data
ENV DATA_DIR=/data
CMD ["node", "src/server.js"]
