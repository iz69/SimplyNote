"""ZIP export/import supports both legacy and current completed markers."""

import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi import UploadFile

from src import config, database


class CheckboxArchiveTest(unittest.IsolatedAsyncioTestCase):
    async def test_checkbox_selectors_round_trip(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            settings = {
                "database": {"path": str(root / "notes.db")},
                "upload": {"dir": str(root / "files")},
            }
            with patch.object(config, "load_config", return_value=settings):
                from src.routers import import_export as router

            with (
                patch.object(database, "_config", settings),
                patch.object(router, "config", settings),
                patch.object(router, "get_current_user", return_value={"id": 1}),
            ):
                database.init_db(settings)
                db = database.get_connection()
                try:
                    await self.check_archive(router, db)
                finally:
                    db.close()

    async def check_archive(self, router, db):
        db.execute(
            "INSERT INTO users (id, username, password, created_at) VALUES (1, 'test', '', '2026-01-01')"
        )
        inline = "本文 \u2611\uFE0F \u2610\uFE0E"
        original = (
            "  \u2611\uFE0F A\n\t\u2610\uFE0E B\n\u2611\uFE0E C\n\u2610\uFE0F D\n\u2612 E\n\u2611 F\n" + inline
        )
        canonical = "  \u2612 A\n\t\u2610 B\n\u2612 C\n\u2610 D\n\u2612 E\n\u2612 F\n" + inline
        db.execute(
            "INSERT INTO notes (user_id, title, content, created_at, updated_at) "
            "VALUES (1, 'list', ?, '2026-01-01', '2026-01-01')",
            (original,),
        )
        db.commit()
        response = router.export_notes("test")
        exported = b"".join([chunk async for chunk in response.body_iterator])
        with zipfile.ZipFile(io.BytesIO(exported)) as archive:
            self.assertEqual(
                archive.read("1`list.md").decode(),
                "  - [x] A\n\t- [ ] B\n- [x] C\n- [ ] D\n- [x] E\n- [x] F\n" + inline,
            )
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, "w") as archive:
            archive.writestr("raw.md", original)
            archive.writestr("old.txt", original)
        for payload in (exported, raw.getvalue()):
            await router.import_notes(UploadFile(io.BytesIO(payload), filename="notes.zip"), "test")
        rows = db.execute("SELECT content FROM notes ORDER BY id").fetchall()
        direct = original.replace("\u2610\uFE0E B", "\u2610 B").replace("\u2610\uFE0F D", "\u2610 D")
        self.assertEqual([row["content"] for row in rows], [original, canonical, direct, direct])
        self.assertEqual(router._from_markdown("- [X] A"), "\u2612 A")