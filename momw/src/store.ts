import { DatabaseSync } from "node:sqlite";

export interface Snapshot {
    source: string;
    lastId: string;
}

export type Review = {
    messageId: string;
    reviewer: string | null;
    revision: number;
};

export class Store {
    private readonly db: DatabaseSync;

    constructor(filename: string) {
        this.db = new DatabaseSync(filename);
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS snapshot (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                body TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS posts (
                fileKey TEXT PRIMARY KEY,
                messageId TEXT UNIQUE NOT NULL,
                reviewer TEXT,
                revision INTEGER NOT NULL DEFAULT 0,
                pending INTEGER NOT NULL DEFAULT 0
            );
        `);
    }

    snapshot(): Snapshot | undefined {
        const row = this.db.prepare("SELECT body FROM snapshot WHERE id = 1").get();
        return row ? JSON.parse(String(row.body)) : undefined;
    }

    save(snapshot: Snapshot) {
        const write = this.db.prepare("INSERT OR REPLACE INTO snapshot VALUES (1, ?)");
        write.run(JSON.stringify(snapshot));
    }

    // Keep the existing database column so earlier review buttons still work.
    posted(noticeKey: string): boolean {
        return Boolean(this.db.prepare("SELECT 1 FROM posts WHERE fileKey = ?").get(noticeKey));
    }

    record(noticeKey: string, messageId: string) {
        this.db.prepare("INSERT INTO posts (fileKey, messageId) VALUES (?, ?)").run(noticeKey, messageId);
    }

    toggle(messageId: string, revision: number, userId: string): Review | undefined {
        // Two people can click the same button. Only the first click at a given revision wins.
        const update = this.db.prepare(`
            UPDATE posts
            SET reviewer = CASE WHEN reviewer IS NULL THEN ? ELSE NULL END,
                revision = revision + 1,
                pending = 1
            WHERE messageId = ? AND revision = ? AND pending = 0
            RETURNING messageId, reviewer, revision
        `);

        return update.get(userId, messageId, revision) as Review | undefined;
    }

    pending(): Review[] {
        const rows = this.db.prepare("SELECT messageId, reviewer, revision FROM posts WHERE pending = 1");
        return rows.all() as Review[];
    }

    synced(review: Review) {
        const update = this.db.prepare("UPDATE posts SET pending = 0 WHERE messageId = ? AND revision = ?");
        update.run(review.messageId, review.revision);
    }

    close() {
        this.db.close();
    }
}
