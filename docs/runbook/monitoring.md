# Runbook: giám sát production (Prometheus, Alertmanager, Grafana)

Quyết định: [ADR-0104](../adr/0104-giam-sat-production.md). Quy tắc cảnh báo: [alerts.md](alerts.md). SLO: [slo.md](slo.md).
Trạng thái: cấu hình đã kiểm cục bộ; **chưa deploy lên VPS, chưa gửi Slack thật**.

## Trước lần deploy đầu tiên (làm một lần, trên VPS)

1. Đo tài nguyên; cần dư ít nhất ~1 GB RAM và vài GB ổ đĩa: `free -m` và `df -h /var/lib/docker`.
2. Cài lại forced command (bản cũ từ chối các đường dẫn `ops/monitoring/...`). Gửi `deploy/omni-ci` lên VPS như bước bootstrap trong
   [ci-cd-vps.md](ci-cd-vps.md), rồi trên VPS: `sudo install -m 755 omni-ci /usr/local/bin/ping-ci`.
3. Tạo Slack Incoming Webhook: <https://api.slack.com/apps> → Create New App → From scratch → Incoming Webhooks (bật) → Add New Webhook to Workspace → chọn kênh (ví dụ `#ping-alerts`) → sao chép URL.
4. Đặt URL vào file bí mật. Không đưa vào repo, `.env.prod` hay tin nhắn chat:

   ```bash
   sudo install -d -m 711 -o deploy -g deploy /opt/ping/secrets
   sudo -u deploy sh -c 'umask 077; read -r url; printf "%s\n" "$url" > /opt/ping/secrets/slack-webhook'
   ls -l /opt/ping/secrets/slack-webhook
   ```

   Lệnh `read` chờ bạn dán URL rồi Enter. File phải là `-rw------- deploy deploy`. Container Alertmanager chạy user `nobody`: nếu `docker logs` báo
   `permission denied`, chạy `sudo chmod 644` trên file **và** `sudo chmod 711` trên thư mục `secrets` (container chạy user `nobody` cần đi qua được thư mục; 711 chỉ cho đi qua, không liệt kê được file).

5. Deploy bình thường (merge vào `main`). `deploy.sh` chạy `monitoring_up` sau khi app lên; lỗi monitoring chỉ in WARNING, không rollback app.

## Truy cập qua SSH tunnel

Ba cổng chỉ bind `127.0.0.1` trên VPS. Từ máy bạn:

```powershell
ssh -i D:\path\to\Ping_key.pem -L 13030:127.0.0.1:13030 -L 19090:127.0.0.1:19090 -L 19093:127.0.0.1:19093 azureuser@20.193.75.48
```

Rồi mở: Grafana <http://localhost:13030/d/ping-http> (và `/d/ping-ai`), Prometheus <http://localhost:19090/targets> (bốn target phải UP), Alertmanager <http://localhost:19093>.

## Kiểm sau deploy (người vận hành)

- `status` của compose: `prometheus`, `alertmanager`, `grafana` đều `healthy`.
- Prometheus Targets: `api-1:4001`, `api-2:4001`, `realtime-1:4001`, `worker:4001` đều UP.
- Gửi thử Slack: trong container Alertmanager chạy `amtool alert add thu severity=ticket --annotation=summary=thu --alertmanager.url=http://127.0.0.1:9093`; tin phải xuất hiện, và sau vài phút có tin `RESOLVED`.
- Không thấy tin: `docker logs pingprod-alertmanager-1` (lỗi `no such host`, `invalid_payload`, `channel_not_found`).

## Đổi cấu hình / gỡ

- Đổi `ops/monitoring/*.prod.yml`, `ops/alerts.yml` hoặc dashboard: merge; `deploy.sh` tạo lại ba container (dữ liệu Prometheus ở volume `prometheusdata`, không mất).
- Tắt: `docker compose -p pingprod -f docker-compose.prod.example.yml stop prometheus alertmanager grafana`. Bỏ `METRICS_PORT` khỏi `&api-environment` nếu muốn đóng `/metrics`.
- Ổ đĩa: Prometheus tự cắt theo 7 ngày hoặc 1 GB; kiểm bằng `docker system df`.

## Đã kiểm / chưa kiểm

Đã kiểm cục bộ: `docker compose config`, `promtool check rules/config` và `test rules`, `amtool check-config`, ba service monitoring của compose production
scrape fixture mô phỏng (bốn target UP), dashboard `ping-http` nạp được và truy vấn từng panel có dữ liệu, tin Slack hiển thị tới một webhook giả cục bộ,
whitelist `omni-ci` nhận đủ file. Chưa kiểm: deploy VPS, Slack thật, RAM/ổ đĩa VPS, lưu lượng thật.
