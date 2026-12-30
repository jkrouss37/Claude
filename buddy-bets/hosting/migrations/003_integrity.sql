-- Result integrity. Adds two columns, and changes no existing result.
-- Run once, before the Worker that uses it. The Worker it replaces keeps working with these in place.
-- `finalized`: when a result first became final. Set once and never cleared, whatever the display state does later.
-- `seq`: goes up with every new stats file or agreement, so grading that started earlier can't overwrite newer work.
ALTER TABLE autos ADD COLUMN finalized INTEGER;
ALTER TABLE autos ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
-- Results that were already final, including ones since moved to review by a late correction.
UPDATE autos SET finalized = updated WHERE state = 'final' OR (state = 'review' AND final_at IS NOT NULL AND updated >= final_at AND bet IN (SELECT id FROM bets WHERE state = 'settled'));
