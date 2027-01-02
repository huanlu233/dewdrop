-- Message sequence is immutable insertion order. Depth and completed turns belong
-- to the path ending at the node, so a fork never copies a transcript.
CREATE UNIQUE INDEX message_owner ON messages(conversationId,id);
ALTER TABLE messages ADD COLUMN parentId TEXT REFERENCES messages(id);
ALTER TABLE messages ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN turns INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN source TEXT NOT NULL DEFAULT 'send';
CREATE INDEX siblings ON messages(conversationId,parentId,role,sequence);

CREATE TABLE branches (
  conversationId TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE,
  branchId INTEGER NOT NULL, origin INTEGER, forkTurn INTEGER NOT NULL DEFAULT 0,
  tail TEXT, revision INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL CHECK(active IN (0,1)),
  createdAt TEXT NOT NULL, used INTEGER NOT NULL, draft TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(conversationId,branchId),
  FOREIGN KEY(conversationId,tail) REFERENCES messages(conversationId,id),
  FOREIGN KEY(conversationId,origin) REFERENCES branches(conversationId,branchId)
) STRICT;
CREATE UNIQUE INDEX active_branch ON branches(conversationId) WHERE active=1;
CREATE TABLE edits (
  conversationId TEXT NOT NULL, branchId INTEGER NOT NULL, messageId TEXT NOT NULL,
  content TEXT NOT NULL, editedAt TEXT NOT NULL,
  PRIMARY KEY(conversationId,branchId,messageId),
  FOREIGN KEY(conversationId,branchId) REFERENCES branches ON DELETE CASCADE,
  FOREIGN KEY(conversationId,messageId) REFERENCES messages(conversationId,id)
) STRICT;
CREATE TABLE summaries (
  conversationId TEXT NOT NULL, branchId INTEGER NOT NULL,
  firstTurn INTEGER NOT NULL CHECK(firstTurn>0), lastTurn INTEGER NOT NULL CHECK(lastTurn>=firstTurn),
  firstMessageId TEXT NOT NULL, lastMessageId TEXT NOT NULL, content TEXT NOT NULL CHECK(length(trim(content))>0),
  PRIMARY KEY(conversationId,branchId,firstTurn),
  FOREIGN KEY(conversationId,branchId) REFERENCES branches ON DELETE CASCADE,
  FOREIGN KEY(conversationId,firstMessageId) REFERENCES messages(conversationId,id),
  FOREIGN KEY(conversationId,lastMessageId) REFERENCES messages(conversationId,id)
) STRICT;
-- v3 cannot distinguish hand-edited summaries. Preserve all invalidated text.
CREATE TABLE summary_history (
  conversationId TEXT NOT NULL, branchId INTEGER NOT NULL, firstTurn INTEGER NOT NULL,
  lastTurn INTEGER NOT NULL, content TEXT NOT NULL, savedAt TEXT NOT NULL,
  FOREIGN KEY(conversationId,branchId) REFERENCES branches ON DELETE CASCADE
) STRICT;

CREATE TEMP TABLE old_path AS
  SELECT m.id, p.id AS parent, m.sequence AS depth,
    sum(CASE WHEN m.role='assistant' AND p.role='user'
      AND trim(m.content,char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))!=''
      AND trim(p.content,char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))!='' THEN 1 ELSE 0 END)
      OVER (PARTITION BY m.conversationId ORDER BY m.sequence) AS turns
  FROM messages m LEFT JOIN messages p ON p.conversationId=m.conversationId AND p.sequence=m.sequence-1;
UPDATE messages SET parentId=p.parent,depth=p.depth,turns=p.turns FROM old_path p WHERE messages.id=p.id;
DROP TABLE old_path;
INSERT INTO branches(conversationId,branchId,tail,active,createdAt,used,draft)
  SELECT c.id,1,(SELECT id FROM messages WHERE conversationId=c.id ORDER BY sequence DESC LIMIT 1),
    1,c.createdAt,1,coalesce(d.draft,'') FROM conversations c LEFT JOIN drafts d ON c.id=d.conversationId;
INSERT INTO summaries SELECT conversationId,1,firstTurn,lastTurn,firstMessageId,lastMessageId,content FROM conversation_summaries;
DROP TABLE conversation_summaries;
DROP TABLE drafts;

CREATE TRIGGER initial_branch AFTER INSERT ON conversations BEGIN
  INSERT INTO branches(conversationId,branchId,active,createdAt,used) VALUES(new.id,1,1,new.createdAt,1);
END;
CREATE TRIGGER check_parent BEFORE INSERT ON messages WHEN NOT EXISTS (
  SELECT 1 FROM branches b LEFT JOIN messages m ON m.id=b.tail
  WHERE b.active=1 AND b.conversationId=new.conversationId AND b.tail IS new.parentId
    AND new.depth=coalesce(m.depth,-1)+1 AND new.sequence>coalesce(m.sequence,-1)
) BEGIN SELECT raise(ABORT,'invalid parent'); END;
CREATE TRIGGER advance_branch AFTER INSERT ON messages BEGIN
  UPDATE branches SET tail=new.id WHERE conversationId=new.conversationId AND active=1;
END;
