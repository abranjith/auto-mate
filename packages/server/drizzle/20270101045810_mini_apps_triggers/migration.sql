-- FEAT-125: accepted app versions never change; only their source run can be cleared, when its task is deleted.
CREATE TRIGGER mini_app_version_immutable BEFORE UPDATE OF id, app_id, version_number, html, sha256, byte_size, summary, restored_from_version_number, created_at ON mini_app_version BEGIN SELECT RAISE(ABORT, 'mini app versions are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER mini_app_version_source_only_nulls BEFORE UPDATE OF source_execution_id ON mini_app_version WHEN NEW.source_execution_id IS NOT NULL BEGIN SELECT RAISE(ABORT, 'mini app version provenance is immutable'); END;
--> statement-breakpoint
INSERT INTO conversation_event_kind (kind, owner, added_in) SELECT 'app_submitted', 'app', 'FEAT-125' WHERE NOT EXISTS (SELECT 1 FROM conversation_event_kind WHERE kind = 'app_submitted');
--> statement-breakpoint
INSERT INTO conversation_event_kind (kind, owner, added_in) SELECT 'app_saved', 'app', 'FEAT-125' WHERE NOT EXISTS (SELECT 1 FROM conversation_event_kind WHERE kind = 'app_saved');
