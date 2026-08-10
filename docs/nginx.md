# Nginx Yapılandırma Notları

Önerilen tek-origin düzeni CORS ihtiyacını kaldırır:

```nginx
server {
    listen 443 ssl http2;
    server_name dosya.example.com;

    client_max_body_size 16m;

    location /api/ {
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
        proxy_read_timeout 300s;
    }

    location / {
        proxy_pass http://127.0.0.1:4200;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Upload chunkı varsayılan 10 MiB olduğu için Nginx body limiti 16 MiB'dir; tek dosya limiti burada kullanılmaz. `proxy_request_buffering off`, chunkın önce Nginx temp alanına bütünüyle yazılmasını önler.

