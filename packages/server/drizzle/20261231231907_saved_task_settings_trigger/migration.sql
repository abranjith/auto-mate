-- FEAT-121: template_revision_immutable lists its columns, so the two new ones need their own trigger.
CREATE TRIGGER template_revision_settings_immutable BEFORE UPDATE OF declared_settings, restored_from_revision_number ON template_revision BEGIN SELECT RAISE(ABORT, 'template revisions are immutable'); END;
