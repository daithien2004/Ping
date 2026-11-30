# ADR-0104: Giám sát production (Prometheus, Alertmanager, Grafana) và cảnh báo về Slack

Status: accepted (cấu hình đã kiểm cục bộ; **chưa deploy lên VPS, chưa gửi Slack thật**)
Date: 2026-11-30

## Context

ADR-0031 định nghĩa metrics và `ops/alerts.yml` nhưng "dựng Prometheus/Alertmanager là việc hạ tầng"; stack ở `ops/monitoring/compose.yml` chỉ chạy local.
Compose production (ADR-0035) có Jaeger (ADR-0100) nhưng không có Prometheus/Grafana, và `api-*`/`realtime-1` cố ý không đặt `METRICS_PORT`,
nên rule `up{job="ping-api"}` và các rule tỉ lệ lỗi/SLO (ADR-0031, `docs/runbook/slo.md`) không có dữ liệu ở production.

## Decision

1. Thêm `prometheus`, `alertmanager`, `grafana` vào `docker-compose.prod.example.yml` với đúng image của bản local
   (`prom/prometheus:v3.15.0`, `prom/alertmanager:v0.28.1`, `grafana/grafana:13.2.4`). Retention Prometheus 7 ngày **và** 1 GB (`--storage.tsdb.retention.size`),
   volume `prometheusdata`. Giới hạn bộ nhớ (`mem_limit`): Prometheus 384 MB, Grafana 192 MB, Alertmanager 128 MB. VPS chạy khoảng 13 container và cấu hình RAM
   không có trong repo (compose ghi "VPS 4 GB RAM" ở chỗ Kafka; chưa đo).
2. Cổng của ba service chỉ publish vào **loopback** của VPS (`127.0.0.1:19090/19093/13030`), không dùng `BIND_ADDRESS` (vốn `0.0.0.0` ở prod), không qua Nginx.
   Truy cập bằng SSH tunnel (`docs/runbook/monitoring.md`). Đây là chỗ lệch nhỏ so với "không publish cổng": `ssh -L` không tới được tên service trong mạng compose,
   nên cần một cổng loopback; loopback không tới được từ ngoài VPS. Vì vậy Grafana giữ anonymous Viewer + tắt form đăng nhập như bản local;
   **bắt buộc bật xác thực nếu sau này bind công khai hay đưa qua Nginx**.
3. `METRICS_PORT: 4001` nằm trong `&api-environment` nên `api-1`, `api-2`, `realtime-1`, `worker` đều mở `/metrics` trên cổng nội bộ 4001
   (`main.ts`, `realtime.ts`, `worker.ts` đã hỗ trợ; không sửa mã). Cổng 4001 không publish, Nginx (`ops/nginx/*`) không có `location` nào tới nó.
4. `ops/monitoring/prometheus.prod.yml`: một job `ping-api` (alerts.yml lọc theo job này) với bốn target, thêm nhãn `service` (api/realtime/worker).
   Nạp `ops/alerts.yml`, trỏ `alertmanager:9093`.
5. `ops/monitoring/alertmanager.prod.yml`: ba receiver Slack (`page`, `ticket`, mặc định), `send_resolved: true`, định tuyến theo `severity`,
   tiêu đề/nội dung gồm tên cảnh báo, mức độ, instance, tóm tắt, đường dẫn runbook. URL webhook đọc từ `api_url_file`
   (`/etc/alertmanager/secrets/slack-webhook`, mount từ `/opt/ping/secrets/`), **không** nằm trong repo, `.env.prod` hay log.
   Cấu hình local (`alertmanager.yml`, webhook thử) giữ nguyên.
6. Dashboard `ops/monitoring/grafana/dashboards/ping-http.json` (provision cùng datasource với bản local, uid `ping-http`).
7. Deploy: `publish-deploy.yml` và whitelist `deploy/omni-ci` gửi/nhận thêm các file monitoring; `deploy/deploy.sh` có bước `monitoring_up`
   **ngoài** `roll_up`, không kích hoạt rollback (lỗi monitoring chỉ in WARNING).

## Metric nào ở process nào (đọc từ mã)

| Process (`service`) | Có                                                                                                                                           | Không có                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| api-1, api-2        | `http_request_duration_seconds` (middleware ở `configureApp`), `dependency_up`, metrics AI/search/qdrant, `db_reads_total`, mặc định Node    | `ws_*` (REALTIME_ROLE=api không có gateway)            |
| realtime-1          | `ws_connections`, `ws_disconnects_total`, `presence_emitted_total`, `dependency_up`, mặc định Node                                           | `http_request_duration_seconds` (không `configureApp`) |
| worker              | `outbox_pending/lag_seconds/dead`, `consumer_lag`, `attachment_jobs_total`, `dependency_up` (kèm `kafka`, `postgres_replica`... khi đăng ký) | `http_request_duration_seconds`, `ws_*`                |

Hệ quả cho `ops/alerts.yml` (đối chiếu từng rule):

- `PingHighErrorRate`, `PingErrorBudget*`, `PingLatencyBudget*`: dùng `http_request_duration_seconds` tổng hợp bằng `sum(...)`, có dữ liệu từ api-1/api-2.
  **Lưu ý**: prom-client chỉ tạo series `status_class="5xx"` khi có 5xx đầu tiên, nên tử số rỗng và các recording rule `ping:http_error_ratio:*`
  trả **rỗng** (không phải 0) cho đến lần 5xx đầu. Rule không báo oan; riêng panel Grafana phải dùng `or vector(0)`.
- `PingPostgresDown`, `PingRedisDown`: có từ cả bốn process; báo khi **bất kỳ** process nào thấy dependency chết.
- `PingSocketDropSpike`: chỉ realtime-1 có `ws_*`; có dữ liệu sau khi bật `METRICS_PORT`. Chỉ báo khi `ws_connections` > 20.
- `PingInstanceDown`: bốn target, nay có dữ liệu.
- `PingAiBudgetWarning`, `PingAiBudgetMetricsUnavailable`: dùng `ai_daily_*` (mọi process đọc cùng số từ Postgres, nên dùng MAX). Ngân sách 0 (`AI_DAILY_BUDGET_USD`) = không báo.
- Chưa có rule cho `outbox_dead`, `consumer_lag`, `dependency_up{name="kafka"}`: dashboard hiển thị nhưng chưa có cảnh báo (nợ).

## Not done / rủi ro

- Chưa deploy; chưa đo `free -m`, `df -h` trên VPS. Thêm tối đa khoảng 900 MB RAM (giới hạn) và tối đa 1 GB ổ đĩa (TSDB): xác nhận trước khi deploy.
- Chưa gửi Slack thật: chỉ kiểm bằng `amtool check-config` và webhook giả cục bộ.
- Forced command `/usr/local/bin/ping-ci` do bootstrap cài **một lần**; bản cũ từ chối đường dẫn mới ("rejected config path"). Phải cài lại `omni-ci` một lần trên VPS trước deploy đầu tiên.
- Chi phí CPU/RAM của tracing (ADR-0100) chưa đo; ADR này không đổi cấu hình tracing.
- Dữ liệu panel HTTP khi kiểm cục bộ là fixture mô phỏng (`apps/api/scripts/drill-http-metrics.ts`), không phải lưu lượng thật.
