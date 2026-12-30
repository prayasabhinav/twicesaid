FROM node:24-alpine
WORKDIR /app
COPY server.mjs mail.mjs client.mjs words.mjs page.mjs ./
COPY public ./public
COPY vendor ./vendor
COPY images/share.png ./images/
# The database is the whole of what is stored. Keep /data on a persistent volume.
# The server runs as the small `node` user this image already carries, so that a break in it is not root.
# It listens on 8080, because a program without root may not bind the port 80. Publish it as you like, as -p 8811:8080.
RUN mkdir -p /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=8080 CHAT_DB=/data/twicesaid.db
VOLUME /data
USER node
# Docker asks every half minute whether the server still answers, and marks it unhealthy if not.
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8080/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.mjs"]
