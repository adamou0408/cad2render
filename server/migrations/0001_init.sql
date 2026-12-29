CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE codes (email TEXT PRIMARY KEY, hash TEXT NOT NULL, expires_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0);
CREATE TABLE sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE studios (id TEXT PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'trial', created_at INTEGER NOT NULL);
CREATE TABLE members (studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('owner','member')), PRIMARY KEY (studio_id, user_id));
CREATE INDEX members_user ON members(user_id);
CREATE TABLE invites (studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE, email TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (studio_id, email));
CREATE INDEX invites_email ON invites(email);
-- 每次儲存 rev 加一；存檔時要帶著讀到的 rev，不一樣就是別人改過了
CREATE TABLE projects (studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE, id TEXT NOT NULL, rev INTEGER NOT NULL, json TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT, PRIMARY KEY (studio_id, id));
CREATE TABLE shares (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, studio_id TEXT NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL, json TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, FOREIGN KEY (studio_id, project_id) REFERENCES projects(studio_id, id) ON DELETE CASCADE);
CREATE INDEX shares_project ON shares(studio_id, project_id);
CREATE TABLE usage (studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE, month TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (studio_id, month));
CREATE TABLE hits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, resets_at INTEGER NOT NULL);
