FROM node:24-alpine
WORKDIR /app
COPY server.mjs mail.mjs client.mjs words.mjs page.mjs ./
COPY public ./public
COPY vendor ./vendor
COPY images/share.png ./images/
# The database is the whole of what is stored. Keep /data on a persistent volume.
ENV HOST=0.0.0.0 PORT=80 CHAT_DB=/data/twicesaid.db
# Set CHAT_URL to the public https address, so the first person's link is printed with it.
VOLUME /data
CMD ["node", "server.mjs"]
