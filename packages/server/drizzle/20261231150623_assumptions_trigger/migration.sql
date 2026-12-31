-- FEAT-117: template_revision_immutable lists its columns, so the new one needs its own trigger.
CREATE TRIGGER template_revision_assumptions_immutable BEFORE UPDATE OF assumptions ON template_revision BEGIN SELECT RAISE(ABORT, 'template revisions are immutable'); END;
