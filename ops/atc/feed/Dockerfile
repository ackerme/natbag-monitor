# שירות התרגום וההגשה לאתר – Node בלבד, בלי תלויות
FROM node:24-alpine
WORKDIR /app
COPY feed.mjs translate.mjs /app/
RUN mkdir /data && chown node /data
ENV NODE_ENV=production PORT=8200 DATA_DIR=/data
USER node
EXPOSE 8200
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8200/healthz || exit 1
CMD ["node", "/app/feed.mjs"]
