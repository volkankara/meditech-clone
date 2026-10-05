# Nginx Yapılandırma Notları

Önerilen tek-origin düzeni CORS ihtiyacını kaldırır:

Güncel bütün şablon [deploy/nginx.conf](../deploy/nginx.conf) dosyasındadır ve Nginx `http` context'inden include edilmelidir. Aşağıdaki kısa parça tek başına production kabulü değildir. Şablon query içermeyen access log formatı, API yanıt buffer'ını kapatma, geçici proxy dosyası sınırı ve `/readyz` yönlendirmesini de içerir.

```nginx
server {
    listen 443 ssl http2;
    server_name dosya.example.com;

    client_max_body_size 32m;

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

Upload chunkı varsayılan 10 MiB, Belge Merkezi belge dosyası varsayılan 20 MB (`DMS_MAX_DOCUMENT_BYTES`) olduğu için Nginx body limiti 32 MiB'dir; büyük dosya limiti burada kullanılmaz. `proxy_request_buffering off`, chunkın önce Nginx temp alanına bütünüyle yazılmasını önler. `proxy_read_timeout 300s`, sözleşme AI incelemesinin en fazla 180 saniyelik sağlayıcı bekleme süresini karşılar.

API için `proxy_buffering off` ve `proxy_max_temp_file_size 0`, JSON envanter/indirme akışlarının ikinci bir büyük disk kopyasına dönüşmesini önler. Bunlar uygulamanın toplam süre/boyut sınırının yerine geçmez. Gerçek Nginx'te `nginx -t`, TLS, query redaksiyonu, yavaş istemci, bağlantı kesilmesi ve upstream kapanışı ayrıca test edilmelidir. SSR portalı PM2 altında 4200 portunda çalışmalıdır; yalnız build çıktısını statik web root'a kopyalamak bu mimarinin kurulumu değildir.
