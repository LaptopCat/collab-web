-- the one shared web: every artist anyone added or found, and every link between them
CREATE TABLE IF NOT EXISTS artists (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  artist_id INTEGER,
  state TEXT NOT NULL DEFAULT 'idle'
);

-- a sorts before b, so each pair is stored once
CREATE TABLE IF NOT EXISTS links (
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  weight INTEGER NOT NULL,
  PRIMARY KEY (a, b)
);
