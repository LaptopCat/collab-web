-- the shared genre web, the same shape as the artist web
CREATE TABLE IF NOT EXISTS genres (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'idle'
);

-- a sorts before b, so each pair is stored once
CREATE TABLE IF NOT EXISTS genre_links (
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  weight INTEGER NOT NULL,
  PRIMARY KEY (a, b)
);
