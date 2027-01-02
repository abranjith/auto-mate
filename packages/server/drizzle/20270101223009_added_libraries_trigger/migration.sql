-- FEAT-123: template_revision_immutable lists its columns, so the new one needs its own trigger.
CREATE TRIGGER template_revision_libraries_immutable BEFORE UPDATE OF library_set_id ON template_revision BEGIN SELECT RAISE(ABORT, 'template revisions are immutable'); END;
