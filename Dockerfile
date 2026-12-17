FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=development

# dependencies first, so editing code does not reinstall them
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

EXPOSE 3000
# docker compose watch restarts this process when you save a file
CMD ["node", "server.js"]
