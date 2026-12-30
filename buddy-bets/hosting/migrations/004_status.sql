-- BB-AUDIT follow-up. Run after 003_integrity.sql and before the new Worker. The old Worker ignores both columns.
-- orig: the kickoff a game had when it was postponed. A different kickoff after that is a real new time.
-- began: play has started at least once. Never cleared, whatever a later status or kickoff says.
ALTER TABLE games ADD COLUMN orig INTEGER;
ALTER TABLE games ADD COLUMN began INTEGER NOT NULL DEFAULT 0;
UPDATE games SET began = 1 WHERE status IN ('live', 'final', 'suspended');
