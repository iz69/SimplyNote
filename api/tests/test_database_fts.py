import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src import database


class NotesFtsTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.config = {"database": {"path": str(Path(directory) / "notes.db")}}
        self.enterContext(patch.object(database, "_config", self.config))
        self.assertEqual(self.initialize(), [])
        self.db = database.get_connection()
        self.addCleanup(self.db.close)
        self.db.execute("""
            INSERT INTO users (id, username, password, created_at)
            VALUES (1, 'test', '', '2026-01-01')
        """)

    def initialize(self):
        statements = []
        conn = database.get_connection()
        conn.set_trace_callback(statements.append)
        with patch.object(database, "get_connection", return_value=conn):
            database.init_db(self.config)
        return [sql for sql in statements
                if "'rebuild'" in sql.lower() or "drop trigger" in sql.lower()]

    def insert(self, content):
        return self.db.execute("""
            INSERT INTO notes (user_id, title, content, created_at, updated_at)
            VALUES (1, 'original', ?, '2026-01-01', '2026-01-01')
        """, (content,)).lastrowid

    def matches(self, term):
        rows = self.db.execute(
            "SELECT rowid FROM notes_fts WHERE notes_fts MATCH ? ORDER BY rowid", (term,)
        )
        return [row[0] for row in rows]

    def check_integrity(self):
        self.db.execute("INSERT INTO notes_fts(notes_fts) VALUES ('integrity-check')")
        # rank=1 also compares the index against the external content table.
        self.db.execute("INSERT INTO notes_fts(notes_fts, rank) VALUES ('integrity-check', 1)")

    def test_new_database(self):
        note = self.insert("abc")
        self.db.commit()
        self.db.execute("UPDATE notes SET content = 'abc def' WHERE id = ?", (note,))
        self.assertEqual(self.matches("def"), [note])
        self.db.execute("UPDATE notes SET content = 'def' WHERE id = ?", (note,))
        self.assertEqual(self.matches("abc"), [])
        self.db.execute("UPDATE notes SET title = 'renamed' WHERE id = ?", (note,))
        self.assertEqual(self.matches("original"), [])
        self.assertEqual(self.matches("renamed"), [note])
        self.assertEqual(self.matches("def"), [note])
        self.check_integrity()
        self.db.execute("DELETE FROM notes WHERE id = ?", (note,))
        self.assertEqual(self.matches("def OR renamed"), [])
        self.check_integrity()

    def install_legacy_triggers(self):
        self.db.executescript("""
            DROP TRIGGER notes_ad;
            DROP TRIGGER notes_au;
            CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
                DELETE FROM notes_fts WHERE rowid = old.id;
            END;
            CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
                DELETE FROM notes_fts WHERE rowid = old.id;
                INSERT INTO notes_fts(rowid, title, content)
                VALUES (new.id, new.title, new.content);
            END;
        """)

    def definitions(self):
        return dict(self.db.execute("""
            SELECT name, sql FROM sqlite_master
            WHERE type = 'trigger' AND name IN ('notes_ad', 'notes_au')
        """))

    def test_upgrade_rebuilds_once(self):
        self.install_legacy_triggers()
        first = self.insert("alpha")
        second = self.insert("beta")
        third = self.insert("gamma")
        # Simulate an incomplete legacy index independently of SQLite version.
        self.db.execute("INSERT INTO notes_fts(notes_fts) VALUES ('delete-all')")
        self.db.commit()
        self.assertEqual(self.matches("gamma"), [])

        changes = self.initialize()
        self.assertEqual(sum("'rebuild'" in sql.lower() for sql in changes), 1)
        definitions = self.definitions()
        self.assertEqual(set(definitions), {"notes_ad", "notes_au"})
        for sql in definitions.values():
            self.assertIn("'delete'", sql.lower())
        self.assertEqual(self.matches("original"), [first, second, third])
        self.check_integrity()
        self.db.execute("UPDATE notes SET content = 'delta epsilon' WHERE id = ?", (first,))
        self.db.execute("DELETE FROM notes WHERE id = ?", (second,))
        self.db.commit()
        self.assertEqual(self.matches("alpha OR beta"), [])
        self.assertEqual(self.matches("delta"), [first])
        self.assertEqual(self.matches("gamma"), [third])
        self.check_integrity()
        self.db.commit()

        self.assertEqual(self.initialize(), [])
        self.assertEqual(self.definitions(), definitions)
        self.check_integrity()
