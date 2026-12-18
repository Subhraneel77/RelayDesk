FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY --chown=node:node src ./src
COPY --chown=node:node db ./db
COPY --chown=node:node test ./test
USER node
EXPOSE 4000
CMD ["npm", "start"]
