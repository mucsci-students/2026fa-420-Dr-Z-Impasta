/**
 * What goes into a schedule PDF, decided from the same reply the viewer shows
 * (docs/web-api.md → `GET /api/schedules/{number}?group=room|faculty`).
 *
 * The PDF looks like the viewer's timetable: one page per room, lab, or faculty member,
 * with a column per weekday, 08:00–20:00 down the side, and a block for each meeting.
 * The blocks are laid out and worded by the same helpers as the timetable on screen
 * (scheduleData.js), so a block in the PDF says exactly what it says on the website.
 *
 * This file has no PDF library and no React: it turns a schedule view plus the user's
 * choices into a plain description of the document (header lines, one timetable per
 * resource, file name). schedulePdfDocument.js draws that description;
 * PdfExportDialog.jsx collects the choices.
 *
 * Nothing here changes the view it is given. The export is read-only.
 */
import {
  DAYS,
  compareEvents,
  eventLines,
  formatMinutes,
  isPlaceable,
  layoutDay,
  toGroups,
  visibleSpan,
} from "./scheduleData.js";

export const NO_SCHEDULES_MESSAGE =
  "No schedules are available to export. Generate or import a schedule first.";
export const FAILED_MESSAGE =
  "PDF export failed. Your existing schedule has not been changed. Please try again.";

export const APP_TITLE = "Dr. ZImpasta Course Schedule";

export const GROUPINGS = {
  room: { label: "Room / Lab", all: "All rooms and labs", one: "Specific room or lab" },
  faculty: { label: "Faculty", all: "All faculty members", one: "Specific faculty member" },
};

/** Paper sizes by the names jsPDF knows. US Letter is the default. Pages are landscape. */
export const PAPER_SIZES = {
  letter: { label: "US Letter (8.5 × 11 in)", name: "US Letter" },
  a4: { label: "A4 (210 × 297 mm)", name: "A4" },
};
export const DEFAULT_PAPER = "letter";

/** The table under a timetable for meetings it can't show: the website's Table columns. */
export const UNPLACED_COLUMNS = ["Course", "Section", "Type", "Faculty", "Room / lab", "Day", "Time"];

const KIND_LABELS = { room: "Room", lab: "Lab", faculty: "Faculty" };
/** The kinds of group each export covers. Online and unassigned meetings have no room. */
const EXPORTED_KINDS = { room: ["room", "lab"], faculty: ["faculty"] };
const ALL_DAY_NAMES = [...DAYS, "Saturday", "Sunday"];

/**
 * An export that can't go ahead, with a message written for the user. `code` is
 * "no_schedules", "invalid_schedule", "invalid_grouping", "invalid_paper",
 * "missing_selection", "unknown_resource", "empty", "malformed", or "load_failed".
 */
export class PdfExportError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "PdfExportError";
    this.code = code;
  }
}

// ------------------------------------------------------------------ formatting

/** "roddy_147" from "Roddy 147": lowercase letters and digits joined by underscores. */
function slug(text) {
  return String(text)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * The download's name: schedule_1_room_lab.pdf, schedule_1_faculty.pdf,
 * schedule_1_room_roddy_147.pdf, schedule_1_lab_mac.pdf, schedule_1_faculty_hardy.pdf.
 * The kind is part of a single resource's name so a room and a lab that share a name
 * get different files.
 */
export function pdfFilename({ number, groupBy, group = null }) {
  const base = `schedule_${number}`;
  if (!group) return `${base}_${groupBy === "faculty" ? "faculty" : "room_lab"}.pdf`;
  const name = slug(group.name) || "unnamed";
  return `${base}_${group.kind}_${name}.pdf`;
}

function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

// ------------------------------------------------------------------ reading the view

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function malformed(detail) {
  return new PdfExportError(
    "malformed",
    `This schedule can't be exported because its data is incomplete (${detail}). ` +
      "Your existing schedule has not been changed.",
  );
}

/** Check the reply has what the export reads, so a bad one fails with a clear message. */
function checkView(view, groupBy) {
  if (!GROUPINGS[groupBy]) {
    throw new PdfExportError("invalid_grouping", "Choose Room / Lab or Faculty to group by.");
  }
  if (view == null) throw new PdfExportError("no_schedules", NO_SCHEDULES_MESSAGE);
  if (!isObject(view) || !Array.isArray(view.groups)) throw malformed("no groups");
  if (!Number.isInteger(view.number) || view.number < 1) {
    throw new PdfExportError("invalid_schedule", "Choose a schedule to export.");
  }
  if (view.group !== groupBy) throw malformed(`grouped by ${view.group}, not ${groupBy}`);
  view.groups.forEach((group, index) => {
    const where = `group ${index + 1}`;
    if (!isObject(group)) throw malformed(where);
    if (typeof group.name !== "string" || typeof group.kind !== "string") {
      throw malformed(`${where} has no name or kind`);
    }
    if (!Array.isArray(group.meetings)) throw malformed(`${group.name} has no meetings list`);
    group.meetings.forEach((meeting, position) => {
      const which = `${group.name}, meeting ${position + 1}`;
      if (!isObject(meeting)) throw malformed(which);
      if (typeof (meeting.course_id ?? meeting.course) !== "string") {
        throw malformed(`${which} has no course`);
      }
    });
  });
}

/** The view with every meeting's course id filled in, as the viewer's helpers expect. */
function withCourseIds(view) {
  return {
    ...view,
    groups: view.groups.map((group) => ({
      ...group,
      meetings: group.meetings.map((meeting) =>
        meeting.course_id == null ? { ...meeting, course_id: meeting.course } : meeting,
      ),
    })),
  };
}

/**
 * The rooms and labs, or the faculty members, this schedule can be exported for:
 * `[{ key, kind, name, type, sectionCount, meetings, events }]` in the server's order.
 * `events` are the viewer's own (scheduleData.js toGroups), one per meeting, in the same
 * order as `meetings`. Online and unassigned groups are left out of the room view because
 * they are not a room or a lab.
 */
export function exportableGroups(view, groupBy) {
  checkView(view, groupBy);
  const shown = toGroups(withCourseIds(view));
  return view.groups
    .map((group, index) => ({ group, shown: shown[index] }))
    .filter(({ group }) => EXPORTED_KINDS[groupBy].includes(group.kind))
    .map(({ group, shown: { key, sectionCount, events } }) => ({
      key,
      kind: group.kind,
      name: group.name,
      type: KIND_LABELS[group.kind],
      sectionCount: Number.isInteger(sectionCount)
        ? sectionCount
        : new Set(events.map((event) => `${event.courseId}.${event.sectionId}`)).size,
      meetings: group.meetings,
      events,
    }));
}

/** Options for the "specific room, lab, or faculty member" list: `[{ value, label }]`. */
export function resourceOptions(view, groupBy) {
  return exportableGroups(view, groupBy).map((group) => ({
    value: group.key,
    label: groupBy === "room" ? `${group.name} (${group.type})` : group.name,
  }));
}

// ------------------------------------------------------------------ one timetable

/**
 * A block on the timetable, positioned as on screen: `start`/`end` are the visible
 * minutes, and the block takes lane `lane` of `lanes` side-by-side lanes.
 */
function toBlock({ event, lane, lanes }) {
  const { when, where } = eventLines(event);
  return {
    ...visibleSpan(event),
    lane,
    lanes,
    isLab: event.isLab,
    course: event.courseId,
    section: event.sectionId ? `.${event.sectionId}` : "",
    kind: event.isLab ? "Lab" : "",
    when,
    where,
  };
}

/** A meeting the timetable can't show, as a row of the website's Table view. */
function toUnplacedRow(event, meeting) {
  const day = event.day ?? ALL_DAY_NAMES[meeting.day_number - 1] ?? "—";
  const start = formatMinutes(event.start);
  const end = formatMinutes(event.end);
  return [
    event.courseId,
    event.sectionId || "—",
    event.isOnline ? "Online" : event.isLab ? "Lab" : "Lecture",
    event.faculty || "—",
    event.place || "—",
    day,
    start === "TBA" && end === "TBA" ? "TBA" : `${start}–${end}`,
  ];
}

/**
 * One room, lab, or faculty member as a timetable: `days` holds each weekday's blocks,
 * and `unplaced` the meetings with no usable weekday or time (the website leaves these
 * off its timetable too, and lists them in its Table view).
 */
function toTimetable(group, groupBy) {
  const placeable = group.events.filter(isPlaceable);
  const unplaced = group.events
    .map((event, index) => ({ event, meeting: group.meetings[index] }))
    .filter(({ event }) => !isPlaceable(event))
    .sort((a, b) => compareEvents(a.event, b.event))
    .map(({ event, meeting }) => toUnplacedRow(event, meeting));

  const notes = [];
  if (groupBy === "room" && group.kind === "room" && placeable.some((event) => event.isLab)) {
    notes.push(
      "A green lab block in a room means the lab meets in the lab named on the block, and this room stays reserved for the section during it.",
    );
  }

  return {
    key: group.key,
    kind: group.kind,
    type: group.type,
    name: group.name,
    summary: `${plural(group.sectionCount, "section")} · ${plural(group.events.length, "meeting")}`,
    days: DAYS.map((day) => ({
      day,
      blocks: layoutDay(placeable.filter((event) => event.day === day)).map(toBlock),
    })),
    unplaced,
    unplacedText: unplaced.length
      ? `${unplaced.length === 1 ? "1 meeting has" : `${unplaced.length} meetings have`} no usable day or time and ${unplaced.length === 1 ? "isn't" : "aren't"} shown on the timetable:`
      : "",
    notes,
    meetingCount: group.events.length,
  };
}

// ------------------------------------------------------------------ the document

/**
 * Describe the PDF for one schedule.
 *
 * - `view`: the server's reply for the schedule, grouped the same way as `groupBy`.
 * - `groupBy`: "room" or "faculty".
 * - `scope`: "all", or "one" with `resourceKey` (a `value` from resourceOptions()).
 * - `paper`: a key of PAPER_SIZES.
 *
 * Returns `{ filename, paper, title, subtitle, details, header, sections, unplacedColumns,
 * footer }`. Each
 * section is one page: `{ kind, type, name, summary, days, unplaced, unplacedText, notes }`,
 * where `days` is `[{ day, blocks }]` and each block is `{ start, end, lane, lanes, isLab,
 * course, section, kind, when, where }`. Throws PdfExportError when the choices are
 * incomplete or there is nothing to export.
 */
export function buildSchedulePdf({ view, groupBy, scope = "all", resourceKey = "", paper }) {
  const groups = exportableGroups(view, groupBy);
  const wording = GROUPINGS[groupBy];
  const paperKey = paper ?? DEFAULT_PAPER;
  if (!PAPER_SIZES[paperKey]) {
    throw new PdfExportError("invalid_paper", "Choose US Letter or A4 paper.");
  }
  if (scope !== "all" && scope !== "one") {
    throw new PdfExportError("missing_selection", "Choose what to export.");
  }

  let chosen = groups;
  if (scope === "one") {
    if (!resourceKey) {
      throw new PdfExportError(
        "missing_selection",
        groupBy === "room" ? "Choose a room or lab to export." : "Choose a faculty member to export.",
      );
    }
    chosen = groups.filter((group) => group.key === resourceKey);
    if (!chosen.length) {
      throw new PdfExportError(
        "unknown_resource",
        groupBy === "room"
          ? `That room or lab has no meetings in schedule ${view.number}. Choose another.`
          : `That faculty member has no meetings in schedule ${view.number}. Choose another.`,
      );
    }
  }

  const sections = chosen
    .filter((group) => group.events.length)
    .map((group) => toTimetable(group, groupBy));

  if (!sections.length) {
    throw new PdfExportError(
      "empty",
      groupBy === "room"
        ? `Schedule ${view.number} has no meetings in a room or lab, so there is nothing to export by room and lab.`
        : `Schedule ${view.number} has no meetings, so there is nothing to export.`,
    );
  }

  // Said once, on the first page of an export of every room and lab: what it leaves out.
  if (groupBy === "room" && scope === "all") {
    const elsewhere = view.groups
      .filter((group) => !EXPORTED_KINDS.room.includes(group.kind))
      .reduce((total, group) => total + group.meetings.length, 0);
    if (elsewhere) {
      sections[0].notes.push(
        `${plural(elsewhere, "meeting")} in this schedule ${elsewhere === 1 ? "is" : "are"} online or ${elsewhere === 1 ? "has" : "have"} no room, so ${elsewhere === 1 ? "it is" : "they are"} not in this PDF. The faculty export shows every meeting.`,
      );
    }
  }

  const single = scope === "one" ? chosen[0] : null;
  const scopeText = single
    ? `${groupBy === "room" ? single.type : "Faculty member"}: ${single.name}`
    : `${wording.all} (${sections.length})`;
  const scheduleText =
    Number.isInteger(view.count) && view.count > 0
      ? `Schedule ${view.number} of ${view.count}`
      : `Schedule ${view.number}`;

  return {
    filename: pdfFilename({ number: view.number, groupBy, group: single }),
    paper: paperKey,
    title: APP_TITLE,
    subtitle: `Schedule ${view.number} - ${groupBy === "room" ? "Room and Lab" : "Faculty"} Schedule`,
    details: [
      ["Schedule", scheduleText],
      ["Grouped By", wording.label],
      ["Export Scope", scopeText],
    ],
    // The small line at the top of every page.
    header: [APP_TITLE, scheduleText, wording.label, scopeText],
    sections,
    unplacedColumns: UNPLACED_COLUMNS,
    footer: `Schedule ${view.number} · ${wording.label}${single ? ` · ${single.name}` : ""}`,
  };
}

/** Counts for the dialog's review: `{ sections, meetings, paper }`. */
export function describeSchedulePdf(pdf) {
  return {
    sections: pdf.sections.length,
    meetings: pdf.sections.reduce((total, section) => total + section.meetingCount, 0),
    paper: PAPER_SIZES[pdf.paper].name,
  };
}
