BEGIN IMMEDIATE;
ALTER TABLE preferences ADD COLUMN autoCompress INTEGER NOT NULL DEFAULT 0 CHECK(autoCompress IN (0,1));
ALTER TABLE preferences ADD COLUMN smartCompress INTEGER NOT NULL DEFAULT 0 CHECK(smartCompress IN (0,1));
ALTER TABLE preferences ADD COLUMN compressionThreshold INTEGER NOT NULL DEFAULT 85
  CHECK(compressionThreshold BETWEEN 5 AND 95 AND compressionThreshold % 5 = 0);
ALTER TABLE preferences ADD COLUMN compressionTurns INTEGER NOT NULL DEFAULT 50 CHECK(compressionTurns > 0);

CREATE TABLE conversation_summaries (
  conversationId TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE,
  firstTurn INTEGER NOT NULL CHECK(firstTurn > 0),
  lastTurn INTEGER NOT NULL CHECK(lastTurn >= firstTurn),
  firstMessageId TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  lastMessageId TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK(length(trim(content)) > 0),
  PRIMARY KEY(conversationId,firstTurn)
) STRICT;
PRAGMA user_version = 2;
COMMIT;
