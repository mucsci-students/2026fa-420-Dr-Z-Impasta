/**
 * Display helpers for the Schedule Viewer.
 *
 * The server groups each schedule (docs/web-api.md → `GET /api/schedules/{number}`):
 *
 *   { number, count, group, totals: { sections, ... },
 *     groups: [ { name, kind, sections, meeting_count,
 *                 meetings: [ { course_id, section, faculty, room, lab, day_number,
 *                               start, end, kind, delivery, ... } ] } ] }
 *
 * `kind` is room, lab, online, or unassigned when grouped by room, and faculty otherwise.
 * This file only reshapes that reply for the timetable and table; it decides nothing
 * about where a meeting belongs. The timetable on screen (Timetable.jsx) and the PDF
 * (schedulePdf.js) both lay out and word their blocks with the helpers here, so the two
 * always match.
 */

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
export const START_HOUR = 8;
export const END_HOUR = 20;

/** Short codes for the days line on timetable blocks, e.g. "MWF" or "TTh". */
const DAY_CODES = ["M", "T", "W", "Th", "F"];

/** Format minutes after midnight as HH:MM, or return TBA for missing or NaN values. */
export function formatMinutes(minutes) {
  if (minutes == null || Number.isNaN(minutes)) return "TBA";
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mins = String(minutes % 60).padStart(2, "0");
  return `${hours}:${mins}`;
}

/** Turn day numbers (1 = Monday … 5 = Friday) into a compact string like "MWF". */
export function formatDays(dayNumbers) {
  return [...dayNumbers]
    .sort((a, b) => a - b)
    .map((day) => DAY_CODES[day - 1])
    .join("");
}

// ------------------------------------------------------------------ timetable layout

const DAY_START = START_HOUR * 60;
const DAY_END = END_HOUR * 60;

/** Return whether a weekday event has a positive duration overlapping the visible hours. */
export function isPlaceable(event) {
  return (
    DAYS.includes(event.day) &&
    event.start != null &&
    event.end != null &&
    event.end > event.start &&
    event.end > DAY_START &&
    event.start < DAY_END
  );
}

/**
 * Assigns each event a lane. Events that overlap form a cluster, and every
 * event in a cluster shares its width equally with the others.
 * Returns `[{ event, lane, lanes }]`.
 */
export function layoutDay(events) {
  const sorted = [...events].sort((a, b) => a.start - b.start || a.end - b.end);
  const placed = [];
  let cluster = [];
  let laneEnds = [];
  let clusterEnd = -1;

  /** Finalize the cluster’s lane counts and reset the overlap tracking state. */
  function flush() {
    cluster.forEach((item) => {
      item.lanes = laneEnds.length;
    });
    placed.push(...cluster);
    cluster = [];
    laneEnds = [];
    clusterEnd = -1;
  }

  sorted.forEach((event) => {
    if (cluster.length && event.start >= clusterEnd) flush();

    let lane = laneEnds.findIndex((end) => end <= event.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(event.end);
    } else {
      laneEnds[lane] = event.end;
    }

    cluster.push({ event, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd, event.end);
  });
  flush();

  return placed;
}

/** An event's start and end in minutes, cut to the visible hours. */
export function visibleSpan(event) {
  return { start: Math.max(event.start, DAY_START), end: Math.min(event.end, DAY_END) };
}

/**
 * The words on a timetable block: the course and section, the days and time it meets
 * ("MWF · 08:00–08:50"), and the room and instructor ("Roddy 140 · Dr. Smith").
 */
export function eventLines(event) {
  const time = `${formatMinutes(event.start)}–${formatMinutes(event.end)}`;
  return {
    name: `${event.courseId}.${event.sectionId}${event.isLab ? " Lab" : ""}`,
    when: [event.days, time].filter(Boolean).join(" · "),
    where: [event.place, event.faculty].filter(Boolean).join(" · "),
  };
}

const GROUP_TYPES = {
  room: "Room",
  lab: "Lab",
  online: "Online",
  unassigned: "Unassigned",
  faculty: "Faculty",
};

/** Where a meeting takes place, for the "Room / lab" column and the faculty view. */
function placeOf(meeting) {
  if (meeting.delivery === "online") return "Online";
  return (meeting.kind === "lab" ? meeting.lab : meeting.room) ?? "";
}

/**
 * The section's own classroom, for a lab meeting: the lab is where the meeting is, and
 * this is the room the class has its lectures in. Empty for lectures and online meetings.
 */
function classroomOf(meeting) {
  if (meeting.kind !== "lab" || meeting.delivery === "online") return "";
  return meeting.room ?? "";
}

/**
 * Which part of a section a meeting belongs to. A section's lectures and its lab
 * meet on different days, so each gets its own days list ("MF" vs "W").
 */
function sectionPartKey(meeting) {
  return `${meeting.course_id}.${meeting.section}:${meeting.kind === "lab" ? "lab" : "lecture"}`;
}

/**
 * Every weekday each section part meets on, across all groups in the schedule —
 * so a block still lists the section's other days when they are in another room.
 */
function daysBySectionPart(groups) {
  const days = new Map();
  for (const group of groups) {
    for (const meeting of group.meetings ?? []) {
      const day = meeting.day_number;
      if (!(day >= 1 && day <= DAYS.length)) continue;
      const key = sectionPartKey(meeting);
      if (!days.has(key)) days.set(key, new Set());
      days.get(key).add(day);
    }
  }
  return days;
}

/** The server's groups as cards, each with the events the timetable and table show. */
export function toGroups(view) {
  const groups = view?.groups ?? [];
  const sectionDays = daysBySectionPart(groups);

  return groups.map((group) => ({
    key: `${group.kind}:${group.name}`,
    name: group.name,
    type: GROUP_TYPES[group.kind] ?? "Unassigned",
    sectionCount: group.sections,
    events: group.meetings.map((meeting, index) => ({
      id: `${index}-${meeting.course}-${meeting.day_number}-${meeting.start}`,
      courseId: meeting.course_id,
      sectionId: meeting.section,
      faculty: meeting.faculty ?? "",
      place: placeOf(meeting),
      classroom: classroomOf(meeting),
      isLab: meeting.kind === "lab",
      isOnline: meeting.delivery === "online",
      day: DAYS[meeting.day_number - 1] ?? null,
      days: formatDays(sectionDays.get(sectionPartKey(meeting)) ?? []),
      start: meeting.start,
      end: meeting.end,
    })),
  }));
}

const PATH_WORDS = { times: "meeting" };

/**
 * Where a problem in a schedule file is, in words. The server locates each problem by its
 * position in the file: "0.1.times.0.day" in a file of several schedules, "1.times.0.day"
 * in a file of one schedule (a list of sections). Either way this gives
 * "Schedule 1 · section 2 · meeting 1 · day" or "Section 2 · meeting 1 · day".
 */
export function describeSchedulePath(path) {
  const parts = String(path ?? "").split(".").filter(Boolean);
  const isIndex = (part) => /^\d+$/.test(part);
  const words = [];
  if (parts.length === 1 || isIndex(parts[1])) words.push(`Schedule ${Number(parts.shift()) + 1}`);
  if (isIndex(parts[0] ?? "")) words.push(`section ${Number(parts.shift()) + 1}`);
  for (const part of parts) {
    if (isIndex(part) && words.length) words[words.length - 1] += ` ${Number(part) + 1}`;
    else words.push(PATH_WORDS[part] ?? part);
  }
  const text = words.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Sort order for tables and exports: by day, then start time, then course. */
export function compareEvents(a, b) {
  const dayA = a.day ? DAYS.indexOf(a.day) : Infinity;
  const dayB = b.day ? DAYS.indexOf(b.day) : Infinity;
  return (
    dayA - dayB ||
    (a.start ?? Infinity) - (b.start ?? Infinity) ||
    a.courseId.localeCompare(b.courseId, undefined, { numeric: true })
  );
}