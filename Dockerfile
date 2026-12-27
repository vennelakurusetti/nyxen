FROM node:26-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.mjs nyxen.html products.json ./
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 FREE_DELIVERY=0
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
