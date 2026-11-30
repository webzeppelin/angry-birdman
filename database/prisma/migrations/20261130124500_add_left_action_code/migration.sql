INSERT INTO "action_codes" ("action_code", "display_name", "updated_at")
VALUES ('LEFT', 'Left', CURRENT_TIMESTAMP)
ON CONFLICT ("action_code") DO NOTHING;
