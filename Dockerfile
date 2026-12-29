FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8000
COPY server.js ./
COPY public ./public
EXPOSE 8000
USER node
CMD ["node", "server.js"]
