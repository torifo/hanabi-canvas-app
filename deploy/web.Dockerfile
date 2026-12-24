FROM nginx:1.31-alpine

# 中継は 1 人で接続を 2 本使う。既定の 1024 では、中継の上限（1,000 人）より先に画面の配信の枠が尽きる
RUN sed -i 's/worker_connections  1024;/worker_connections  4096;/' /etc/nginx/nginx.conf \
  && grep -q 'worker_connections  4096;' /etc/nginx/nginx.conf

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY dist/ /usr/share/nginx/html/

EXPOSE 80
