# Hướng Dẫn Kết Nối MCP Server — Phòng Khám BS. Trần Văn Diệu (v2.5 Pro)

Hệ thống tích hợp sẵn **Model Context Protocol (MCP) Server** chuẩn `2025-03-26` chạy ngay trên máy cá nhân (hỗ trợ cả **Streamable HTTP** tại `/mcp` lẫn **Local Stdio** qua `mcp-stdio.ts`).

> **Bảo mật mặc định**:
> - Tất cả khóa API được băm **SHA-256** trong `server_data/clinic.sqlite` (chỉ hiển thị 1 lần lúc tạo).
> - Mặc định bật **`maskPii = true`** (tự động ẩn SĐT, CCCD 12 số, mã BHYT và địa chỉ chi tiết của bệnh nhân khi AI truy vấn).
> - Mặc định dùng quyền **`read_only`**; chỉ khi cấp khóa `read_write` AI mới được bật/tắt công tắc IoT.
> - Hỗ trợ khóa **`lanOnly`** để chặn tuyệt đối mọi request từ Internet.
> - Mọi lời gọi `tools/call` đều được ghi nhận vào **Nhật ký an ninh (Audit Logs)**.

---

## Bước 0: Tạo MCP API Key trên giao diện Web

1. Đăng nhập tài khoản **Master Admin (`SUPER_ADMIN`)** tại `http://localhost:3000`.
2. Bấm nút **MCP AI** trên thanh Header (hoặc mở `Ctrl+K` → gõ `MCP`).
3. Trong tab **Quản Lý MCP API Keys**, đặt tên (VD: `ChatGPT`, `Gemini CLI`), chọn quyền (`read_only` khuyến nghị), giữ bật **Ẩn PII bệnh nhân** rồi bấm **Tạo Khóa API**.
4. Sao chép khóa `pk_mcp_...` (chỉ hiện 1 lần duy nhất).

---

## 1. Kết nối với ChatGPT (Web / Desktop)

ChatGPT yêu cầu URL **HTTPS công khai**:
1. Bấm **Mạng Nội Bộ / Tunnel** trên Header → bật **Cloudflare Tunnel (1-Click)** để nhận link dạng `https://xxxx.trycloudflare.com`.
2. Trên ChatGPT: vào **Settings → Connectors / Apps** (hoặc bật *Developer Mode*) → **Create Connector**.
3. Điền thông tin:
   - **MCP Server URL**: `https://xxxx.trycloudflare.com/mcp`
   - **Authentication**: `Bearer Token` / `API Key` → dán khóa `pk_mcp_...`
4. Lưu và thử hỏi ChatGPT: *"Lấy tổng quan phòng khám và thống kê doanh thu 7 ngày qua"*.
5. Khi không dùng nữa, tắt Cloudflare Tunnel trên Header để đóng cổng Internet hoàn toàn.

---

## 2. Kết nối với Gemini CLI (`~/.gemini/settings.json`)

```json
{
  "mcpServers": {
    "phong-kham-bs-dieu": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer pk_mcp_THAY_BANG_KHOA_CUA_BAN"
      }
    }
  }
}
```

Hoặc chạy qua **Local Stdio** (không cần mở cổng mạng):

```json
{
  "mcpServers": {
    "phong-kham-bs-dieu-local": {
      "command": "npx",
      "args": ["tsx", "mcp-stdio.ts"],
      "cwd": "C:/Users/admin/antigravity/Phong_Kham",
      "env": {
        "MCP_MASK_PII": "true",
        "MCP_ALLOW_WRITE": "false"
      }
    }
  }
}
```

---

## 3. Kết nối với Google Antigravity

Thêm cấu hình `phong-kham-bs-dieu` vào file cấu hình MCP của Antigravity (`~/.gemini/antigravity/mcp_config.json`) dùng đúng đoạn JSON Streamable HTTP hoặc Local Stdio ở mục 2.

---

## 4. Kết nối với Claude Desktop (`claude_desktop_config.json`)

- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`
- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "phong-kham-bs-dieu": {
      "command": "npx",
      "args": ["tsx", "mcp-stdio.ts"],
      "cwd": "C:/Users/admin/antigravity/Phong_Kham",
      "env": {
        "MCP_MASK_PII": "true",
        "MCP_ALLOW_WRITE": "true"
      }
    }
  }
}
```

Khởi động lại Claude Desktop sau khi lưu file.

---

## 5. Kết nối với Cursor IDE (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "phong-kham-bs-dieu": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer pk_mcp_THAY_BANG_KHOA_CUA_BAN"
      }
    }
  }
}
```

---

## 6. Kiểm thử nhanh bằng cURL

```bash
curl -sS -X POST "http://localhost:3000/mcp" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer pk_mcp_THAY_BANG_KHOA_CUA_BAN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"clinic_get_overview","arguments":{}}}'
```

---

## Danh sách 10 Tools MCP tích hợp

| Tool | Quyền | Mô tả |
|---|---|---|
| `clinic_get_overview` | `read_only` | Tổng quan phòng khám, số BN, toa, thuốc, camera, IoT, SQLite |
| `clinic_search_patients` | `read_only` | Tìm bệnh nhân (tự động ẩn PII khi bật `maskPii`) |
| `clinic_search_prescriptions` | `read_only` | Tra cứu toa thuốc theo tên, chẩn đoán ICD-10, thuốc, ngày |
| `clinic_search_drugs` | `read_only` | Tìm trong 3.100+ biệt dược Việt Nam |
| `clinic_check_drug_safety` | `read_only` | Chạy kiểm tra tương tác & an toàn lâm sàng 5 tầng offline |
| `clinic_get_revenue_stats` | `read_only` | Thống kê doanh thu & lượt khám theo ngày |
| `clinic_list_iot_devices` | `read_only` | Trạng thái công tắc thông minh & ngữ cảnh IoT |
| `clinic_list_cameras` | `read_only` | Danh sách camera & dung lượng lưu trữ (đã ẩn mật khẩu) |
| `clinic_toggle_iot_device` | `read_write` | Bật/tắt công tắc IoT (Tuya / HA / Webhook / Virtual) |
| `clinic_run_iot_scene` | `read_write` | Chạy ngữ cảnh phòng khám (Mở cửa / Khám / Đóng cửa) |
