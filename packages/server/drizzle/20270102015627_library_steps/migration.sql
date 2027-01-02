-- FEAT-123: a run's steps show which libraries were added, and why one was not.
INSERT INTO conversation_event_kind (kind, owner, added_in) SELECT 'library_step', 'app', 'FEAT-123' WHERE NOT EXISTS (SELECT 1 FROM conversation_event_kind WHERE kind = 'library_step');
