FROM node:22-bookworm-slim
WORKDIR /opt/concarneau
ENV NODE_ENV=production PORT=8082
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY app ./app
COPY config ./config
COPY content ./content
COPY views ./views
COPY server.js ./
USER node
EXPOSE 8082
CMD ["node", "server.js"]
