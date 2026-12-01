"""Regressões HTTP do ciclo com usuários, conexões e banco descartáveis."""
import unittest
from datetime import date, timedelta
from unittest.mock import call, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

import test_house_concurrency as fixtures
from app.db import Base, get_db
from app.models import CycleDay, CyclePeriod, CyclePrediction, User, Wallet
from app.routers import auth, cycle, push_routes
from app.security import create_token


class CycleTests(unittest.TestCase):
    disposable_engine = fixtures.HouseConcurrencyTest.disposable_engine
    race = fixtures.HouseConcurrencyTest.race

    def setUp(self):
        engine = self.disposable_engine()
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine, autoflush=False)
        self.headers = []
        with self.sessions.begin() as db:
            for slug in ("dona", "par"):
                u = User(slug=slug, name=slug, password_hash="teste", tracks_cycle=slug == "dona")
                db.add(u)
                db.flush()
                db.add(Wallet(user_id=u.id, balance=0))
                self.headers.append({"Authorization": "Bearer " + create_token(u)})

        def test_db():
            with self.sessions() as db:
                yield db

        self.app = FastAPI()
        for router in (cycle.router, auth.router, push_routes.avisos):
            self.app.include_router(router)
        self.app.dependency_overrides[get_db] = test_db
        self.client = TestClient(self.app, headers=self.headers[0])
        self.addCleanup(self.client.close)
        self.events = self.enterContext(patch.object(cycle, "publish"))
        self.enterContext(patch.object(cycle.push, "PUSH_ENABLED", False))
        self.enterContext(patch.object(cycle, "today", return_value=date(2026, 6, 10)))

    def period(self, start, **changes):
        return self.client.post("/api/cycle/period", json={"start_day": start, **changes})

    def privacy(self, share):
        return self.client.put("/api/cycle/privacy", json={"share": share})

    def test_end_validation_and_retry_preserve_closed_period(self):
        self.period("2026-05-01", end_day="2026-05-05").raise_for_status()
        self.period("2026-05-01").raise_for_status()
        for end in ("inválida", "", "2026-06-11"):
            with self.subTest(end=end):
                self.assertEqual(self.period("2026-05-01", end_day=end).status_code, 400)
        rows = self.client.get("/api/cycle/periods").json()["items"]
        self.assertEqual(rows, [{"start_day": "2026-05-01", "end_day": "2026-05-05"}])
        self.assertEqual(self.client.delete("/api/cycle/period/2026-05-01extra").status_code, 400)
        self.period("2026-05-01", end_day=None).raise_for_status()
        self.assertIsNone(self.client.get("/api/cycle/periods").json()["items"][0]["end_day"])

    def test_overlaps_in_both_orders_and_on_edit(self):
        self.period("2026-05-12", end_day="2026-05-16").raise_for_status()
        for start, end in (("2026-05-15", "2026-05-17"), ("2026-05-05", "2026-05-12"),
                           ("2026-05-10", None)):
            self.assertEqual(self.period(start, end_day=end).status_code, 409)
        self.period("2026-05-01", end_day="2026-05-03").raise_for_status()
        self.assertEqual(self.period("2026-05-01", end_day="2026-05-14").status_code, 409)
        self.period("2026-04-01").raise_for_status()
        self.assertEqual(self.period("2026-04-10").status_code, 409)
        self.period("2026-04-11").raise_for_status()

    def test_old_month_calendar_and_recorded_day_follow_current_share(self):
        self.period("2025-02-02", end_day="2025-02-06").raise_for_status()
        path = "/api/cycle/day/2025-02-04"
        calendar = "/api/cycle/calendar?start=2025-02-01&end=2025-02-28"
        self.client.put(path, json={"notes": "registro antigo", "flow": "light"}).raise_for_status()
        original = self.client.get(path).json()
        partner = self.headers[1]
        owner_days = self.client.get(calendar).json()["days"]
        self.assertIn("inicio", owner_days[1]["marks"])
        self.assertIn("menstruacao", owner_days[3]["marks"])
        self.assertTrue(owner_days[3]["has_log"])
        for share in ("completo", "resumo", "nada"):
            self.privacy(share).raise_for_status()
            with self.subTest(share=share):
                day = self.client.get(path, headers=partner)
                month = self.client.get(calendar, headers=partner)
                if share == "completo":
                    self.assertEqual(day.status_code, 200)
                    self.assertEqual(day.json(), original)
                    self.assertEqual(month.json()["days"], owner_days)
                    self.assertEqual(self.client.put(path, headers=partner, json={"notes": "outra"}).status_code, 403)
                    self.assertEqual(self.client.delete(path, headers=partner).status_code, 403)
                else:
                    self.assertEqual(day.status_code, 403)
                    if share == "nada":
                        self.assertEqual(month.status_code, 403)
                    else:
                        days = month.json()["days"]
                        self.assertEqual(len(days), 28)
                        for cell in days:
                            self.assertTrue({"inicio", "menstruacao"}.isdisjoint(cell["marks"]), cell)
                            self.assertFalse(cell["has_log"])
                            self.assertIsNone(cell["flow"])
        self.assertEqual(self.client.get(path).json(), original)

    def test_open_period_marks_ten_inclusive_days_across_month_boundary(self):
        self.period("2026-04-27").raise_for_status()
        days = self.client.get("/api/cycle/calendar?start=2026-04-27&end=2026-05-07").json()["days"]
        self.assertEqual([d["day"] for d in days if "menstruacao" in d["marks"]],
                         [(date(2026, 4, 27) + timedelta(days=i)).isoformat() for i in range(10)])
        self.assertEqual(self.period("2026-05-06").status_code, 409)
        self.period("2026-05-07").raise_for_status()

    def test_history_cursor_reaches_older_periods_without_duplicates(self):
        days = [date(2023, 1, 1) + timedelta(days=i*28) for i in range(27)]
        with self.sessions.begin() as db:
            db.add_all(CyclePeriod(user_id=1, start_day=d) for d in days)
        first = self.client.get("/api/cycle/periods").json()
        self.assertEqual(len(first["items"]), 24)
        rest = self.client.get("/api/cycle/periods", params={"before": first["next_before"]}).json()
        self.assertIsNone(rest["next_before"])
        self.assertEqual([r["start_day"] for r in first["items"] + rest["items"]],
                         [d.isoformat() for d in reversed(days)])

    def test_daily_log_partial_clear_calendar_and_delete(self):
        path = "/api/cycle/day/2026-06-09"
        calendar = "/api/cycle/calendar?start=2026-06-09&end=2026-06-09"
        self.client.put(path, json={"energy": 3}).raise_for_status()
        self.assertTrue(self.client.get(calendar).json()["days"][0]["has_log"])
        self.client.put(path, json={"notes": "nota", "symptoms": ["cólica"], "flow": "heavy"}).raise_for_status()
        row = self.client.put(path, json={"energy": None, "symptoms": None, "flow": None}).json()["log"]
        self.assertEqual((row["energy"], row["symptoms"], row["flow"], row["notes"]), (None, [], "none", "nota"))
        self.assertEqual(self.client.delete(path, headers=self.headers[1]).status_code, 403)
        self.client.delete(path).raise_for_status()
        self.assertIsNone(self.client.get(path).json()["log"])
        self.assertFalse(self.client.get(calendar).json()["days"][0]["has_log"])
        self.assertEqual(self.client.delete(path).status_code, 404)

    def test_privacy_event_and_reconnect_agree_for_both_profiles(self):
        for share in ("nada", "resumo", "completo"):
            self.events.reset_mock()
            self.assertEqual(self.privacy(share).json(), {"share": share})
            self.assertCountEqual(self.events.call_args_list, [
                call("cycle", {"reason": "privacy", "share": share}, to_user=i) for i in (1, 2)
            ])
            for headers in self.headers:
                self.assertEqual(self.client.get("/api/me", headers=headers).json()["cycle_privacy"]["share"], share)
        self.events.reset_mock()
        self.assertEqual(self.privacy("todos").status_code, 400)
        self.events.assert_not_called()

    def test_view_uses_one_brasilia_day_for_analysis_log_and_both_readers(self):
        day = date(2026, 6, 10)
        self.period("2026-06-09").raise_for_status()
        self.client.put("/api/cycle/day/2026-06-10", json={"energy": 2}).raise_for_status()
        for share in ("resumo", "completo", "nada"):
            self.privacy(share).raise_for_status()
            for owner, headers in zip((True, False), self.headers):
                with self.subTest(share=share, owner=owner), patch.object(cycle, "today", side_effect=[day]):
                    view = self.client.get("/api/cycle", headers=headers).json()
                    if not owner and share == "nada":
                        self.assertNotIn("today", view)
                        continue
                    self.assertEqual((view["today"], view["cycle_day"]), ("2026-06-10", 2))
                    if owner or share == "completo":
                        self.assertEqual(view["today_log"]["day"], view["today"])
                    else:
                        self.assertNotIn("today_log", view)

    def test_private_diary_events_and_historical_responses(self):
        path = "/api/cycle/day/2026-06-10"
        for share in ("completo", "resumo", "nada"):
            self.privacy(share).raise_for_status()
            self.events.reset_mock()
            self.client.put(path, json={"notes": "diário " + share}).raise_for_status()
            recipients = (1, 2) if share == "completo" else (1,)
            self.assertCountEqual(self.events.call_args_list, [
                call("cycle", {"reason": "day"}, to_user=i) for i in recipients
            ])
            partner = self.client.get("/api/cycle", headers=self.headers[1]).json()
            history = self.client.get("/api/cycle/periods", headers=self.headers[1])
            if share == "completo":
                self.assertEqual(partner["today_log"]["notes"], "diário completo")
                self.assertEqual(history.status_code, 200)
            else:
                self.assertTrue({"today_log", "last_period_start", "period_length", "warnings"}.isdisjoint(partner))
                self.assertEqual(history.status_code, 403)
                self.assertEqual(partner["available"], share != "nada")
        self.events.reset_mock()
        self.period("2026-04-01").raise_for_status()
        self.client.delete("/api/cycle/period/2026-04-01").raise_for_status()
        self.assertEqual(self.events.call_args_list, [call("cycle", {"reason": "period"}, to_user=1)] * 2)

    def test_notification_history_respects_changed_privacy(self):
        self.privacy("completo").raise_for_status()
        self.period("2026-05-01").raise_for_status()
        def notices():
            return self.client.get("/api/notifications", headers=self.headers[1]).json()
        self.assertIn("menstruação", notices()["items"][0]["body"])
        self.privacy("resumo").raise_for_status()
        self.assertNotIn("menstruação", notices()["items"][0]["body"])
        self.privacy("nada").raise_for_status()
        self.assertEqual(notices(), {"items": [], "unread": 0})

    def test_parallel_first_view_and_refresh_of_cached_phase(self):
        self.headers[1] = self.headers[0]
        responses = self.race([("GET", "/api/cycle", None)] * 2)
        self.assertEqual([r.status_code for r in responses], [200, 200])
        with self.sessions() as db:
            self.assertEqual(db.query(CyclePrediction).count(), 1)
        self.period("2026-06-10").raise_for_status()
        with patch.object(cycle, "today", return_value=date(2026, 6, 20)):
            phase = self.client.get("/api/cycle").json()["phase"]["code"]
        with self.sessions() as db:
            self.assertEqual(db.query(CyclePrediction).one().current_phase, phase)

    def test_parallel_privacy_changes_leave_both_shells_on_committed_value(self):
        self.headers[1] = self.headers[0]
        responses = self.race([("PUT", "/api/cycle/privacy", {"share": share}) for share in ("nada", "completo")])
        self.assertEqual([r.status_code for r in responses], [200, 200])
        committed = self.client.get("/api/me").json()["cycle_privacy"]["share"]
        for uid in (1, 2):
            values = [event.args[1]["share"] for event in self.events.call_args_list
                      if event.kwargs["to_user"] == uid]
            self.assertCountEqual(values, ["nada", "completo"])
            self.assertEqual(values[-1], committed)

    def test_competing_first_writes_merge_independent_daily_fields(self):
        self.headers[1] = self.headers[0]
        path = "/api/cycle/day/2026-06-09"
        replies = self.race([("PUT", path, {"notes": "nota"}), ("PUT", path, {"energy": 4})])
        self.assertEqual([r.status_code for r in replies], [200, 200])
        with self.sessions() as db:
            row = db.query(CycleDay).one()
            self.assertEqual((row.notes, row.energy), ("nota", 4))

    def test_expected_same_field_conflict_is_atomic_and_retry_is_idempotent(self):
        self.headers[1] = self.headers[0]
        path = "/api/cycle/day/2026-06-09"
        self.client.put(path, json={"notes": "inicial"}).raise_for_status()
        changes = [
            {"notes": "A", "energy": 4, "expected": {"notes": "inicial", "energy": None}},
            {"notes": "B", "mood": "pra baixo", "expected": {"notes": "inicial", "mood": ""}},
        ]
        self.events.reset_mock()
        replies = self.race([("PUT", path, body) for body in changes])
        self.assertCountEqual([r.status_code for r in replies], [200, 409])
        self.assertEqual(self.events.call_count, 1)
        winner = next(i for i, reply in enumerate(replies) if reply.status_code == 200)
        row = self.client.get(path).json()["log"]
        self.assertEqual((row["notes"], row["energy"], row["mood"]),
                         ("A", 4, "") if winner == 0 else ("B", None, "pra baixo"))
        retry = self.client.put(path, json=changes[winner])
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(retry.json()["log"], row)
        self.assertEqual(self.events.call_count, 1)

    def test_expected_disjoint_first_writes_and_legacy_client(self):
        self.headers[1] = self.headers[0]
        path = "/api/cycle/day/2026-06-09"
        replies = self.race([("PUT", path, {"flow": "light", "expected": {"flow": "none"}}),
                             ("PUT", path, {"energy": 3, "expected": {"energy": None}})])
        self.assertEqual([r.status_code for r in replies], [200, 200])
        row = self.client.get(path).json()["log"]
        self.assertEqual((row["flow"], row["energy"]), ("light", 3))
        # O cliente anterior envia somente os valores a gravar.
        update = self.client.put(path, json={"flow": "medium"}).json()["log"]
        self.assertEqual((update["flow"], update["energy"]), ("medium", 3))
        self.assertEqual(self.client.put(path, json={"energy": 2, "expected": {"notes": ""}}).status_code, 422)
        self.assertEqual(self.client.get(path).json()["log"]["energy"], 3)

    def test_competing_periods_keep_prediction_consistent(self):
        self.headers[1] = self.headers[0]
        path = "/api/cycle/period"
        replies = self.race([("POST", path, {"start_day": d}) for d in ("2026-05-09", "2026-05-10")])
        self.assertCountEqual([r.status_code for r in replies], [200, 409])
        with self.sessions() as db:
            self.assertEqual(db.query(CyclePeriod).count(), 1)
            self.assertEqual(db.query(CyclePrediction).one().based_on_cycles, 0)
        row = self.client.get("/api/cycle/periods").json()["items"][0]
        self.client.delete(path + "/" + row["start_day"]).raise_for_status()
        with self.sessions() as db:
            self.assertEqual(db.query(CyclePrediction).one().current_phase, "desconhecida")
