PRAGMA user_version = 1;
CREATE TABLE migration (
  id INTEGER PRIMARY KEY CHECK(id=1),
  completed INTEGER NOT NULL CHECK(completed IN (0,1)),
  cleared INTEGER NOT NULL CHECK(cleared IN (0,1))
) STRICT;
INSERT INTO migration VALUES(1,0,0);
CREATE TABLE cards (
  id TEXT PRIMARY KEY, category TEXT NOT NULL CHECK(category IN ('角色卡','世界书','补充卡')),
  name TEXT NOT NULL, description TEXT NOT NULL, content TEXT NOT NULL,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
) STRICT;
CREATE TABLE conversations (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, titleMode TEXT NOT NULL CHECK(titleMode IN ('automatic','manual')),
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, modelProfileId TEXT, modelId TEXT,
  officialSystemPrompt TEXT NOT NULL, archived INTEGER NOT NULL CHECK(archived IN (0,1))
) STRICT;
CREATE INDEX conversations_recent ON conversations(archived,updatedAt DESC);
-- The source card or provider may no longer exist. These IDs are historical references.
CREATE TABLE conversation_snapshots (
  conversationId TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE, position INTEGER NOT NULL CHECK(position >= 0),
  id TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN ('角色卡','世界书','补充卡')),
  name TEXT NOT NULL, content TEXT NOT NULL, sourceUpdatedAt TEXT NOT NULL, "order" INTEGER NOT NULL,
  PRIMARY KEY(conversationId,position), UNIQUE(conversationId,id)
) STRICT;
CREATE TABLE messages (
  conversationId TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE, sequence INTEGER NOT NULL CHECK(sequence >= 0),
  id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL,
  createdAt TEXT NOT NULL, UNIQUE(conversationId,sequence)
) STRICT;
CREATE TABLE drafts (
  conversationId TEXT PRIMARY KEY REFERENCES conversations ON DELETE CASCADE, draft TEXT NOT NULL
) STRICT;
CREATE TABLE providers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, baseUrl TEXT NOT NULL, selectedModel TEXT NOT NULL,
  updatedAt INTEGER NOT NULL, context INTEGER, maxTokens INTEGER, upstreamContext INTEGER, upstreamMaxTokens INTEGER,
  FOREIGN KEY(id,selectedModel) REFERENCES models(providerId,modelId) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE models (
  providerId TEXT NOT NULL REFERENCES providers ON DELETE CASCADE, position INTEGER NOT NULL CHECK(position >= 0), modelId TEXT NOT NULL,
  PRIMARY KEY(providerId,position), UNIQUE(providerId,modelId)
) STRICT;
CREATE TABLE credentials (
  providerId TEXT PRIMARY KEY REFERENCES providers ON DELETE CASCADE, version INTEGER NOT NULL CHECK(version=1),
  iv TEXT NOT NULL, ciphertext TEXT NOT NULL
) STRICT;
CREATE TABLE preferences (
  id INTEGER PRIMARY KEY CHECK(id=1), stream INTEGER NOT NULL CHECK(stream IN (0,1)),
  autoTitle INTEGER NOT NULL CHECK(autoTitle IN (0,1))
) STRICT;
CREATE TABLE local_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
