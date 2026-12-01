-- Expand (rule 13): cột nullable, code cũ bỏ qua. Mang requestId của request tạo event tới consumer để grep log API và worker bằng cùng một mã.
ALTER TABLE "OutboxEvent" ADD COLUMN "requestId" TEXT;
