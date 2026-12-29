FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY server.js ./
COPY public ./public
EXPOSE 8000
USER node
CMD ["node", "server.js"]
