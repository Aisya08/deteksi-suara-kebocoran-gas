FROM nginx:alpine

# Gunakan konfigurasi nginx pada port 8055
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Salin aset web statis ke direktori root nginx
COPY index.html /usr/share/nginx/html/index.html
COPY css/ /usr/share/nginx/html/css/
COPY js/ /usr/share/nginx/html/js/
COPY model/ /usr/share/nginx/html/model/

EXPOSE 8055

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8055/ || exit 1
