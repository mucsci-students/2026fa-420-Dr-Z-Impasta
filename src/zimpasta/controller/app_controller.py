"""The application controller: every GUI action, as one method, coordinating the Model.

A view never touches the Model directly. It asks the web API, the API calls one method
here, and the method tells the Model what to do and returns plain data for the view. That
keeps each workflow (load a file, apply an edit, run the scheduler, move the results into
the viewer, import or export schedules) in one testable place, independent of HTTP.

Methods return JSON-ready dictionaries. Expected failures are raised as the Model's own
exceptions (``WorkspaceError``, ``ScheduleError``, ``GenerationBusy``, ...); the web layer
turns them into error responses.
"""

import threading
from collections.abc import Callable, Mapping
from contextlib import AbstractContextManager
from datetime import datetime
from pathlib import PurePath

from zimpasta.controller.assistant import AIClient, Assistant, ChatBusy, client_from_environment
from zimpasta.model import catalog
from zimpasta.model.accounts import AccountService, AccountStore, store_from_environment
from zimpasta.model.generate import (
    DEFAULT_SOLVER_TIMEOUT_MS,
    GenerationResult,
    Schedule,
    generation_steps,
)
from zimpasta.model.generation_job import (
    EventLoopRunner,
    GenerationBusy,
    GenerationJob,
    JobStatus,
    ThreadRunner,
)
from zimpasta.model.schedules import ExportedSchedules, ScheduleSet
from zimpasta.model.workspace import ConfigWorkspace, ExportedConfig


class AppController:
    """Coordinates the configuration workspace, the generation job, and the schedule set."""

    def __init__(
        self,
        *,
        generator: Callable = generation_steps,
        clock: Callable[[], datetime] = datetime.now,
        solver_timeout_ms: int | None = DEFAULT_SOLVER_TIMEOUT_MS,
        runner: ThreadRunner | EventLoopRunner | None = None,
        max_schedules: int | None = None,
        ai_client_factory: Callable[[], AIClient] | None = client_from_environment,
        ai_unavailable_reason: str | None = None,
        account_store_factory: Callable[[], AccountStore] | None = store_from_environment,
        accounts_unavailable_reason: str | None = None,
        prevDoc: dict | None = None,
    ) -> None:
        """``runner`` and ``max_schedules`` are for the browser version (``zimpasta.browser``):
        generation on the event loop, and at most ``max_schedules`` per run.

        ``ai_client_factory`` creates the AI assistant's connection when it is first used;
        tests pass a fake. ``None`` means this version has no assistant, for the reason in
        ``ai_unavailable_reason``.

        ``account_store_factory`` connects to the account database when accounts are first
        used (``DATABASE_URL``); tests pass an in-memory SQLite store. ``None`` means this
        version has no accounts, for ``accounts_unavailable_reason``."""
        self._clock = clock
        self._lock = threading.RLock()
        self.workspace = ConfigWorkspace(clock=clock)
        self.schedules = ScheduleSet(clock=clock)
        self.job = GenerationJob(
            generator=generator,
            on_success=self._store_results,
            on_schedule=self._show_schedule,
            clock=clock,
            solver_timeout_ms=solver_timeout_ms,
            runner=runner,
            max_limit=max_schedules,
        )
        self.assistant = Assistant(
            self,
            client_factory=ai_client_factory,
            clock=clock,
            unavailable_reason=ai_unavailable_reason,
        )
        self.accounts = AccountService(
            self.workspace,
            self.schedules,
            store_factory=account_store_factory,
            unavailable_reason=accounts_unavailable_reason,
        )
        self.prevDoc = prevDoc

    # -------------------------------------------------------------------- state

    def state(self) -> dict:
        """What the header and every mode need to render: config, generation, schedules,
        and whether the AI chat is available, busy, or has new entries."""
        with self._lock:
            summary = self.schedules.summary()
            return {
                "config": self.workspace.snapshot(),
                "generation": self.job.status().to_dict(self._clock()),
                "schedules": {
                    key: summary[key] for key in ("count", "source", "name", "created_at")
                },
                "assistant": self.assistant.summary(),
                "account": self.accounts.status(),
            }

    # ------------------------------------------------------------ configuration

    def configuration(self) -> dict:
        """The configuration document with its state and section labels."""
        return {
            "state": self.workspace.snapshot(),
            "document": self.workspace.document(),
            "sections": self.workspace.section_labels(),
        }

    def configuration_state(self) -> dict:
        """The configuration's state (status, name, revisions, unsaved changes, problems,
        counts) without its contents: the ``config`` part of :meth:`state`."""
        return self.workspace.snapshot()

    def transaction(self) -> AbstractContextManager[None]:
        """Make several edits as one: if any of them raises, all of them are undone. The AI
        assistant applies a request's changes this way."""
        return self.workspace.transaction()

    def schema(self) -> dict:
        return catalog.configuration_schema()

    def options(self) -> dict:
        """Choice lists for forms, and ``generation.max_schedules``: the most schedules
        one run may generate, or ``None`` for no limit beyond the library's own."""
        return {**catalog.options(), "generation": {"max_schedules": self.job.max_limit}}

    def new_configuration(self, *, discard_changes: bool = False) -> dict:
        self.workspace.new(discard_changes=discard_changes)
        return self.configuration()

    def load_configuration(
        self, filename: str, content: str, *, discard_changes: bool = False
    ) -> dict:
        """Load JSON text the user picked in the browser. Only the file's name is kept."""
        self.workspace.load_text(
            content, filename=_file_name(filename), discard_changes=discard_changes
        )
        return self.configuration()

    def load_configuration_file(self, path) -> dict:
        """Load a file named on the command line when the GUI starts."""
        self.workspace.load_file(path)

        # push document to history
        self.push_history_data(self.configuration()["document"])

        return self.configuration()

    def validate_configuration(self) -> dict:
        report = self.workspace.validate()
        return {"report": report.to_dict(), "state": self.workspace.snapshot()}

    def export_configuration(self) -> ExportedConfig:
        return self.workspace.export_text()

    def mark_configuration_saved(self, revision: int, filename: str | None = None) -> dict:
        self.workspace.mark_saved(revision, _file_name(filename) if filename else None)
        return self.workspace.snapshot()

    def list_items(self, area: str) -> dict:
        items = self.workspace.items(area)
        return {"area": area, "items": items}

    def get_item(self, area: str, index: int) -> dict:
        return {"area": area, "index": index, "item": self.workspace.item(area, index)}

    def add_item(self, area: str, item: object) -> dict:
        change = self.workspace.add(area, item)
        return {
            **self.configuration(),
            "change": change.to_dict(),
            "index": len(self.workspace.items(area)) - 1,
        }

    def replace_item(self, area: str, index: int, item: object, *, force: bool = False) -> dict:
        change = self.workspace.replace(area, index, item, force=force)
        return {**self.configuration(), "change": change.to_dict(), "index": index}

    def delete_impact(self, area: str, index: int) -> dict:
        return self.workspace.delete_impact(area, index).to_dict()

    def delete_item(self, area: str, index: int, *, force: bool = False) -> dict:
        change, impact = self.workspace.remove(area, index, force=force)
        return {**self.configuration(), "change": change.to_dict(), "impact": impact.to_dict()}

    def update_time_slots(self, values: Mapping) -> dict:
        change = self.workspace.update_time_slots(values)
        return {**self.configuration(), "change": change.to_dict()}

    def update_settings(self, values: Mapping) -> dict:
        change = self.workspace.update_settings(values)
        return {**self.configuration(), "change": change.to_dict()}

    def push_history_data(self, doc: dict):
        """Retrieve changes made by the AI chatbot (the backend)
        & send them to frontend history"""
        self.prevDoc = doc

    def set_history_data_to_empty(self):
        """Sets self.prevDoc to None so that data that was already
        retrieved isn't seen as new data"""
        self.prevDoc = {}

    def get_prev_doc(self):
        with self._lock:
            doc = self.prevDoc
            self.set_history_data_to_empty()
            return doc

    # --------------------------------------------------------------- generation

    def start_generation(self, *, limit: object = None, optimizer_flags: object = None) -> dict:
        """Run the scheduler on the last valid configuration with per-run overrides.

        Open drafts in the editor never reach the Model, so the run always uses the
        configuration as last applied and validated.
        """
        with self._lock:
            config = self.workspace.require_valid()
            status = self.job.start(
                config,
                limit=limit,
                optimizer_flags=optimizer_flags,
                config_name=self.workspace.name,
                config_revision=self.workspace.revision,
            )
            return status.to_dict(self._clock())

    def generation_status(self) -> dict:
        return self.job.status().to_dict(self._clock())

    def cancel_generation(self) -> dict:
        return self.job.cancel().to_dict(self._clock())

    def _show_schedule(self, schedule: Schedule, number: int, status: JobStatus) -> None:
        """Called by the job as each schedule is found, so the viewer shows it right away.

        The run's first schedule replaces the viewer's schedules; the rest are added after
        it while the run continues.
        """
        with self._lock:
            if number == 1:
                self.schedules.start_generated(
                    schedule,
                    limit=getattr(status.settings, "limit", 0),
                    optimizer_flags=getattr(status.settings, "optimizer_flags", []),
                    config_name=status.config_name,
                )
            else:
                self.schedules.add_generated(schedule)

    def _store_results(self, result: GenerationResult, status: JobStatus) -> None:
        """Called by the job on success: the complete set becomes the viewer's schedules."""
        with self._lock:
            self.schedules.replace_generated(result, config_name=status.config_name)

    # ---------------------------------------------------------------- schedules

    def schedule_summary(self) -> dict:
        with self._lock:
            return self.schedules.summary()

    def schedule_count(self) -> int:
        with self._lock:
            return self.schedules.count

    def schedule_view(self, number: int, group: str = "room") -> dict:
        with self._lock:
            return self.schedules.view(number, group)

    def import_schedules(self, filename: str, content: str) -> dict:
        with self._lock:
            self.schedules.import_text(content, filename=_file_name(filename))
            return self.schedules.summary()

    def export_schedules(self, which: str | int = "all", fmt: str = "json") -> ExportedSchedules:
        with self._lock:
            return self.schedules.export(which, fmt)

    def clear_schedules(self) -> dict:
        with self._lock:
            self.schedules.clear()
            return self.schedules.summary()

    # ---------------------------------------------------------------- assistant

    def chat(self) -> dict:
        """The chat transcript and whether the assistant can be used."""
        return self.assistant.transcript()

    def chat_send(self, message: str) -> dict:
        """Answer one chat message, carrying out the actions it asks for through the tools."""
        return self.assistant.send(message)

    def chat_answer(self, pending_id: str, answer: str, filename: str | None = None) -> dict:
        """Confirm or cancel a pending action, or report that a prepared save finished."""
        return self.assistant.answer(pending_id, answer, filename)

    def chat_clear(self) -> dict:
        return self.assistant.clear()

    # ----------------------------------------------------------------- accounts

    def account(self) -> dict:
        """Who is logged in, the open state, and whether it is saved to the account."""
        return self.accounts.status()

    def sign_up(self, username: str, password: str, *, discard_changes: bool = False) -> dict:
        """Create an account and log in. What is open becomes the account's first state."""
        with self._lock:
            self._require_idle()
            self.accounts.sign_up(username, password, discard_changes=discard_changes)
            self.assistant.clear()
            return self._account_reply()

    def log_in(self, username: str, password: str, *, discard_changes: bool = False) -> dict:
        """Log in and reopen the state that was open last time."""
        with self._lock:
            self._require_idle()
            self.accounts.log_in(username, password, discard_changes=discard_changes)
            self.assistant.clear()
            return self._account_reply()

    def log_out(self) -> dict:
        """Save the open state, close it, and log out. The chat is cleared too."""
        with self._lock:
            self._require_idle()
            self.accounts.log_out()
            self.assistant.clear()
            return self._account_reply()

    def list_states(self) -> dict:
        return {"states": self.accounts.list_states(), "account": self.accounts.status()}

    def create_state(self, name: str, *, copy_current: bool = False) -> dict:
        """Save the open state, then create a new one (empty, or a copy) and open it."""
        with self._lock:
            self._require_idle()
            self.accounts.create_state(name, copy_current=copy_current)
            return self._account_reply()

    def open_state(self, state_id: int) -> dict:
        """Save the open state, then switch to another."""
        with self._lock:
            self._require_idle()
            self.accounts.switch_state(state_id)
            return self._account_reply()

    def rename_state(self, state_id: int, name: str) -> dict:
        self.accounts.rename_state(state_id, name)
        return self.list_states()

    def delete_state(self, state_id: int) -> dict:
        self.accounts.delete_state(state_id)
        return self.list_states()

    def _require_idle(self) -> None:
        """Switching what is open mid-run or mid-chat would mix two states' work."""
        if self.job.status().running:
            raise GenerationBusy()
        if self.assistant.summary()["busy"]:
            raise ChatBusy()

    def _account_reply(self) -> dict:
        return {
            "states": self.accounts.list_states() if self.accounts.logged_in else [],
            "state": self.state(),
        }


def _file_name(name: str) -> str:
    """Just the file name, whatever path a browser or client sent along with it."""
    return PurePath(name.replace("\\", "/")).name or "untitled.json"
