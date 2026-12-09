-- when each row last changed, in ms, so a tab only fetches what changed since its last load
ALTER TABLE artists ADD COLUMN updated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE links ADD COLUMN updated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genres ADD COLUMN updated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE genre_links ADD COLUMN updated INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS artists_updated ON artists (updated);
CREATE INDEX IF NOT EXISTS links_updated ON links (updated);
CREATE INDEX IF NOT EXISTS genres_updated ON genres (updated);
CREATE INDEX IF NOT EXISTS genre_links_updated ON genre_links (updated);
