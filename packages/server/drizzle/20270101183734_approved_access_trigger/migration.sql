-- FEAT-123: template_revision_immutable lists its columns, so the new one needs its own trigger.
CREATE TRIGGER template_revision_access_immutable BEFORE UPDATE OF access_reasons ON template_revision BEGIN SELECT RAISE(ABORT, 'template revisions are immutable'); END;
