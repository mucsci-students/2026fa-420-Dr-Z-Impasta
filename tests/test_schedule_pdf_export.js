/**
 * PDF export of the Schedule Viewer (frontend/src/modes/viewer/schedulePdf*.js).
 * Run with `node --test ../tests/test_schedule_pdf_export.js` in frontend/.
 *
 * The schedules are tests/fixtures/pdf_export_schedules.json, a file in the format
 * Load JSON imports. tests/fixtures/pdf_export_views.json holds what the server answers
 * for each of its schedules (`GET /api/schedules/{n}?group=room|faculty`);
 * tests/model/test_pdf_export_fixture.py keeps the two files in step.
 *
 * The PDF looks like the viewer's timetable: a landscape page per room, lab, or faculty
 * member, with a block for each meeting. Most tests draw a real PDF and read the text back
 * out of it, with where each piece of text is on the page.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { exportSchedulePdf } from "../frontend/src/modes/viewer/exportSchedulePdf.js";
import { saveFile } from "../frontend/src/files.js";
import { eventLines, layoutDay, toGroups } from "../frontend/src/modes/viewer/scheduleData.js";
import {
  FAILED_MESSAGE,
  NO_SCHEDULES_MESSAGE,
  PdfExportError,
  buildSchedulePdf,
  describeSchedulePdf,
  exportableGroups,
  pdfFilename,
  resourceOptions,
} from "../frontend/src/modes/viewer/schedulePdf.js";
import {
  createSchedulePdfFile,
  drawSchedulePdf,
  pdfText,
} from "../frontend/src/modes/viewer/schedulePdfDocument.js";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const VIEWS = JSON.parse(fs.readFileSync(path.join(FIXTURES, "pdf_export_views.json"), "utf-8"));
const LONG_NAME = "Dr. Maximiliana Alexandrovna Featherstonehaugh-Montgomery-Vanderbilt III";
const NOW = new Date(2026, 10, 13, 10, 13);
const MARGIN = 36;
const WIN_1252 = new TextDecoder("windows-1252");

/** The server's reply for schedule `number`, frozen so any attempt to change it throws. */
function view(number, group) {
  return deepFreeze(structuredClone(VIEWS[number][group]));
}

function deepFreeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * The PDF's pages, each a list of `{ text, x, y, font, size }` in drawing order. `y` is
 * measured from the top of the page, as jsPDF places it; `font` is jsPDF's font key. Text is stored in the PDF as Windows-1252, the
 * built-in font's encoding, so the en dash in "08:00–08:50" reads back as itself.
 */
function readPages(doc) {
  const height = doc.internal.pageSize.getHeight();
  const streams = doc.output().split("endstream").slice(0, -1);
  return streams
    .map((chunk) => chunk.slice(chunk.lastIndexOf("stream") + 6))
    .filter((content) => content.includes(" Tj"))
    .map((content) => {
      const items = [];
      let x = 0;
      let y = 0;
      let font = "";
      let size = 0;
      for (const line of content.split("\n")) {
        const sized = /^\/(F\d+) ([\d.]+) Tf$/.exec(line);
        if (sized) [font, size] = [sized[1], Number(sized[2])];
        const moved = /^(-?[\d.]+) (-?[\d.]+) Td$/.exec(line);
        if (moved) [x, y] = [Number(moved[1]), height - Number(moved[2])];
        const shown = /^(?:T\* )?\((.*)\) Tj$/.exec(line);
        if (shown) {
          const raw = shown[1].replace(/\\([()\\])/g, "$1");
          items.push({ text: WIN_1252.decode(Buffer.from(raw, "latin1")), x, y, font, size });
        }
      }
      return items;
    });
}

function draw(options) {
  const pdf = buildSchedulePdf(options);
  const doc = drawSchedulePdf(pdf, { now: NOW });
  const pages = readPages(doc);
  return { pdf, doc, pages, texts: pages.flat().map((item) => item.text) };
}

/** A section's blocks as "Day start-end | course .section · Lab | when | where" lines. */
function blocksOf(pdf, name, kind) {
  const section = pdf.sections.find((s) => s.name === name && (!kind || s.kind === kind));
  assert.ok(section, `no section for ${name}`);
  return section.days.flatMap(({ day, blocks }) =>
    blocks.map(
      (b) =>
        `${day.slice(0, 3)} ${b.start}-${b.end} | ${b.course} ${b.section}${b.kind ? ` · ${b.kind}` : ""} | ${b.when} | ${b.where}`,
    ),
  );
}

function expectError(action, code) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof PdfExportError, `expected a PdfExportError, got ${error}`);
    assert.equal(error.code, code);
    assert.ok(error.message.length > 10);
    return true;
  });
}

// ------------------------------------------------------------------ file names

test("file names describe the schedule, grouping, and resource", () => {
  assert.equal(pdfFilename({ number: 1, groupBy: "room" }), "schedule_1_room_lab.pdf");
  assert.equal(pdfFilename({ number: 1, groupBy: "faculty" }), "schedule_1_faculty.pdf");
  assert.equal(
    pdfFilename({ number: 2, groupBy: "room", group: { kind: "room", name: "Roddy 140" } }),
    "schedule_2_room_roddy_140.pdf",
  );
  assert.equal(
    pdfFilename({ number: 2, groupBy: "room", group: { kind: "lab", name: "Linux" } }),
    "schedule_2_lab_linux.pdf",
  );
  assert.equal(
    pdfFilename({ number: 3, groupBy: "faculty", group: { kind: "faculty", name: "Dr. Smith" } }),
    "schedule_3_faculty_dr_smith.pdf",
  );
  assert.equal(
    pdfFilename({ number: 1, groupBy: "faculty", group: { kind: "faculty", name: "../Zoë?" } }),
    "schedule_1_faculty_zoe.pdf",
  );
});

// ------------------------------------------------------------------ looks like the website

test("all rooms and labs: one timetable page per room and lab, rooms first", () => {
  const { pdf, pages, texts } = draw({ view: view(1, "room"), groupBy: "room" });

  assert.deepEqual(
    pdf.sections.map((section) => `${section.type}: ${section.name}`),
    ["Room: Annex 12", "Room: Roddy 140", "Room: Roddy 147", "Lab: Annex 12", "Lab: Linux", "Lab: Mac"],
  );
  assert.equal(pdf.filename, "schedule_1_room_lab.pdf");
  assert.equal(pages.length, 6);
  pdf.sections.forEach((section, index) => {
    const page = pages[index].map((item) => item.text);
    // The name, its badge, and its counts, as above the timetable on screen.
    assert.ok(page.includes(section.name), section.name);
    assert.ok(page.includes(section.type.toUpperCase()), `${section.name} has its badge`);
    assert.ok(page.includes(section.summary), `${section.name}: ${section.summary}`);
    assert.ok(page.includes("Lecture") && page.includes("Lab meeting"), "the legend");
    // The small line at the top says which schedule this is.
    for (const part of ["Dr. ZImpasta Course Schedule", "Schedule 1 of 3", "Room / Lab", "All rooms and labs (6)"]) {
      assert.ok(page.includes(part), `${part} on page ${index + 1}`);
    }
    assert.ok(page.includes("Generated November 13, 2026 at 10:13 AM"));
    assert.ok(page.includes(`Page ${index + 1} of 6`));
  });
  assert.deepEqual(pdf.details, [
    ["Schedule", "Schedule 1 of 3"],
    ["Grouped By", "Room / Lab"],
    ["Export Scope", "All rooms and labs (6)"],
  ]);
  assert.ok(texts.includes("1 section · 2 meetings") && texts.includes("3 sections · 9 meetings"));
});

test("every page is the website's weekly grid: Monday to Friday across, 08:00 to 19:00 down", () => {
  const { pages } = draw({ view: view(1, "room"), groupBy: "room", scope: "one", resourceKey: "room:Roddy 140" });
  const page = pages[0];
  const find = (text) => page.find((item) => item.text === text);

  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map(find);
  days.forEach((day) => assert.ok(day, "every weekday is a column"));
  // Left to right, on one row.
  for (let i = 1; i < days.length; i += 1) {
    assert.ok(days[i].x > days[i - 1].x);
    assert.equal(days[i].y, days[0].y);
  }
  const hours = Array.from({ length: 12 }, (_, i) => find(`${String(8 + i).padStart(2, "0")}:00`));
  hours.forEach((hour, i) => assert.ok(hour, `${8 + i}:00 is labelled`));
  // Top to bottom, evenly spaced, below the day names.
  const step = hours[1].y - hours[0].y;
  assert.ok(step >= 35, "an hour is tall enough for a class's three lines");
  hours.forEach((hour, i) => assert.ok(Math.abs(hour.y - hours[0].y - i * step) < 0.01));
  assert.ok(hours[0].y > days[0].y);
  assert.ok(!page.some((item) => item.text === "20:00"), "the grid ends at 20:00, as on screen");
});

test("a room's blocks say what the website's blocks say, at the same times", () => {
  const { pdf } = draw({ view: view(1, "room"), groupBy: "room" });

  assert.deepEqual(blocksOf(pdf, "Roddy 140", "room"), [
    "Mon 480-530 | CMSC 161 .02 | MWF · 08:00–08:50 | Roddy 140 · Dr. Smith",
    "Mon 540-590 | CMSC 161 .01 | MWF · 09:00–09:50 | Roddy 140 · Dr. Smith",
    "Tue 660-735 | CMSC 162 .01 | TTh · 11:00–12:15 | Roddy 140 · Dr. Jones",
    "Wed 480-530 | CMSC 161 .02 | MWF · 08:00–08:50 | Roddy 140 · Dr. Smith",
    "Wed 540-590 | CMSC 161 .01 | MWF · 09:00–09:50 | Roddy 140 · Dr. Smith",
    // The lab meets in Linux; this room stays reserved for the section meanwhile.
    "Wed 780-890 | CMSC 162 .01 · Lab | W · 13:00–14:50 | Linux · Dr. Jones",
    "Thu 660-735 | CMSC 162 .01 | TTh · 11:00–12:15 | Roddy 140 · Dr. Jones",
    "Fri 480-530 | CMSC 161 .02 | MWF · 08:00–08:50 | Roddy 140 · Dr. Smith",
    "Fri 540-590 | CMSC 161 .01 | MWF · 09:00–09:50 | Roddy 140 · Dr. Smith",
  ]);
  // CMSC 340.02 does not keep its room during its lab, so Roddy 147 has no lab block for it.
  assert.deepEqual(blocksOf(pdf, "Roddy 147", "room"), [
    "Mon 600-650 | CMSC 453 .01 | MW · 10:00–10:50 | Roddy 147 · Dr. Brown",
    "Mon 840-890 | CMSC 340 .02 | MF · 14:00–14:50 | Roddy 147 · Dr. Smith",
    "Wed 600-650 | CMSC 453 .01 | MW · 10:00–10:50 | Roddy 147 · Dr. Brown",
    "Thu 960-1070 | CMSC 453 .01 · Lab | Th · 16:00–17:50 | Annex 12 · Dr. Brown",
    "Fri 840-890 | CMSC 340 .02 | MF · 14:00–14:50 | Roddy 147 · Dr. Smith",
  ]);
  assert.ok(pdf.sections[1].notes.some((note) => note.startsWith("A green lab block in a room")));
  assert.ok(!pdf.sections[3].notes.length, "a lab's own page needs no note");
});

test("the blocks are worded by the website's own timetable code", () => {
  // Whatever the viewer's Timetable shows for a room, the PDF shows for it too.
  const shown = toGroups(VIEWS[1].room).find((group) => group.key === "room:Roddy 147");
  const { pdf } = draw({ view: view(1, "room"), groupBy: "room", scope: "one", resourceKey: "room:Roddy 147" });
  const onScreen = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].flatMap((day) =>
    layoutDay(shown.events.filter((event) => event.day === day)).map(({ event }) => eventLines(event)),
  );
  const inPdf = pdf.sections[0].days.flatMap(({ blocks }) => blocks);
  assert.deepEqual(
    inPdf.map((block) => [block.when, block.where]),
    onScreen.map((lines) => [lines.when, lines.where]),
  );
});

test("each block is printed inside its day's column at its time", () => {
  const { pages } = draw({ view: view(1, "room"), groupBy: "room", scope: "one", resourceKey: "room:Roddy 140" });
  const page = pages[0];
  const day = (name) => page.find((item) => item.text === name);
  const hour = (label) => page.find((item) => item.text === label).y;
  const lines = (text) => page.filter((item) => item.text === text);

  // The 08:00 and 09:00 classes on Monday, Wednesday, and Friday, in that order.
  const eight = lines("MWF · 08:00–08:50");
  const nine = lines("MWF · 09:00–09:50");
  assert.equal(eight.length, 3);
  assert.equal(nine.length, 3);
  for (const [index, name] of ["Monday", "Wednesday", "Friday"].entries()) {
    assert.ok(Math.abs(eight[index].x - day(name).x) < 10, `08:00 class is under ${name}`);
  }
  // Each block's text starts in its hour's row.
  eight.forEach((item) => assert.ok(item.y > hour("08:00") - 10 && item.y < hour("09:00") - 10));
  nine.forEach((item) => assert.ok(item.y > hour("09:00") - 10 && item.y < hour("10:00") - 10));
  // The lab on Wednesday at 13:00 has its three lines, in order.
  const lab = ["CMSC 162", " .01", " · Lab", "W · 13:00–14:50", "Linux · Dr. Jones"].map(
    (text) => page.find((item) => item.text === text && item.y > hour("13:00") - 10),
  );
  lab.forEach((item) => assert.ok(item, "every part of the lab block is printed"));
  assert.ok(lab[3].y > lab[0].y && lab[4].y > lab[3].y);
  assert.ok(lab[0].y < hour("14:00"));
});

test("the PDF uses the website's colors: light blue lectures, light green labs", () => {
  const doc = drawSchedulePdf(buildSchedulePdf({ view: view(1, "room"), groupBy: "room" }), { now: NOW });
  const source = doc.output();
  const texts = readPages(doc).flat().map((item) => item.text);

  // jsPDF writes colors as fractions of 255: --event-lecture-bg #e7effb, --event-lab-bg #e6f4ea.
  assert.match(source, /\n0\.91 0\.94 0\.98 rg\n/, "lecture blocks");
  assert.match(source, /\n0\.9 0\.96 0\.92 rg\n/, "lab blocks");
  assert.match(source, /\/BaseFont \/Helvetica-Bold/);
  // It is the timetable, not the page around it.
  for (const word of ["Load JSON", "Export PDF", "Clear results", "Timetable", "Configuration", "Group by"]) {
    assert.ok(!texts.some((text) => text.includes(word)), `${word} is not in the PDF`);
  }
});

test("meetings at the same time share their column side by side, as on screen", () => {
  const busy = structuredClone(VIEWS[1].room);
  const room = busy.groups.find((group) => group.name === "Roddy 140" && group.kind === "room");
  const sample = room.meetings[0];
  room.meetings.push({ ...sample, course: "CMSC 499.01", course_id: "CMSC 499", section: "01", day_number: 1, start: 480, end: 530 });
  const { pdf } = draw({ view: busy, groupBy: "room", scope: "one", resourceKey: "room:Roddy 140" });

  const monday = pdf.sections[0].days[0].blocks;
  const clash = monday.filter((block) => block.start === 480);
  assert.equal(clash.length, 2);
  assert.deepEqual(clash.map((block) => [block.lane, block.lanes]).sort(), [[0, 2], [1, 2]]);
  // The 09:00 class doesn't overlap them, so it keeps the whole column.
  assert.deepEqual(monday.filter((block) => block.start === 540).map((b) => b.lanes), [1]);
});

test("a room and a lab with the same name stay separate", () => {
  const { pdf } = draw({ view: view(1, "room"), groupBy: "room" });

  assert.deepEqual(blocksOf(pdf, "Annex 12", "room"), [
    `Tue 810-885 | CMSC 420 .01 | TTh · 13:30–14:45 | Annex 12 · ${LONG_NAME}`,
    `Thu 810-885 | CMSC 420 .01 | TTh · 13:30–14:45 | Annex 12 · ${LONG_NAME}`,
  ]);
  assert.deepEqual(blocksOf(pdf, "Annex 12", "lab"), [
    "Thu 960-1070 | CMSC 453 .01 · Lab | Th · 16:00–17:50 | Annex 12 · Dr. Brown",
  ]);
  const options = resourceOptions(view(1, "room"), "room");
  assert.deepEqual(
    options.filter((option) => option.label.startsWith("Annex 12")),
    [
      { value: "room:Annex 12", label: "Annex 12 (Room)" },
      { value: "lab:Annex 12", label: "Annex 12 (Lab)" },
    ],
  );
});

test("a specific room: only that room is in the PDF", () => {
  const { pdf, pages, texts } = draw({
    view: view(1, "room"),
    groupBy: "room",
    scope: "one",
    resourceKey: "room:Roddy 147",
  });

  assert.deepEqual(pdf.sections.map((section) => section.name), ["Roddy 147"]);
  assert.equal(pages.length, 1);
  assert.equal(pdf.filename, "schedule_1_room_roddy_147.pdf");
  assert.ok(texts.includes("Room: Roddy 147") && texts.includes("Roddy 147") && texts.includes("ROOM"));
  assert.ok(!texts.some((text) => text.includes("Roddy 140") || text.includes("Linux")));
  assert.ok(!texts.includes("CMSC 161"));
});

test("a specific lab: only that lab is in the PDF", () => {
  const { pdf, texts } = draw({
    view: view(1, "room"),
    groupBy: "room",
    scope: "one",
    resourceKey: "lab:Annex 12",
  });

  assert.deepEqual(pdf.sections.map((section) => `${section.type}: ${section.name}`), ["Lab: Annex 12"]);
  assert.equal(pdf.filename, "schedule_1_lab_annex_12.pdf");
  assert.ok(texts.includes("Lab: Annex 12") && texts.includes("LAB"));
  assert.ok(!texts.includes("ROOM"));
  assert.ok(!texts.includes("CMSC 420"), "the room named Annex 12 must not be mixed in");
  assert.ok(texts.includes("CMSC 453"));
});

test("online meetings and meetings without a room are counted, not given a room", () => {
  const { pdf, pages, texts } = draw({ view: view(1, "room"), groupBy: "room" });

  assert.ok(!pdf.sections.some((section) => ["Online", "No room"].includes(section.name)));
  assert.ok(!texts.includes("CMSC 101"));
  const note = pdf.sections[0].notes.find((text) => text.startsWith("3 meetings"));
  assert.ok(note, "the PDF says how many meetings are not in it");
  assert.match(note, /online or have no room/);
  assert.ok(pages[0].some((item) => item.text.startsWith("3 meetings in this schedule")));
});

// ------------------------------------------------------------------ faculty export

test("all faculty: a timetable per faculty member with where each meeting is", () => {
  const { pdf, texts } = draw({ view: view(1, "faculty"), groupBy: "faculty" });

  assert.deepEqual(
    pdf.sections.map((section) => section.name),
    ["Dr. Brown", "Dr. Jones", LONG_NAME, "Dr. Smith"],
  );
  assert.ok(pdf.sections.every((section) => section.type === "Faculty"));
  assert.equal(pdf.filename, "schedule_1_faculty.pdf");
  assert.ok(texts.includes("All faculty members (4)") && texts.includes("FACULTY"));
  assert.deepEqual(blocksOf(pdf, "Dr. Smith"), [
    "Mon 480-530 | CMSC 161 .02 | MWF · 08:00–08:50 | Roddy 140 · Dr. Smith",
    "Mon 540-590 | CMSC 161 .01 | MWF · 09:00–09:50 | Roddy 140 · Dr. Smith",
    "Mon 840-890 | CMSC 340 .02 | MF · 14:00–14:50 | Roddy 147 · Dr. Smith",
    "Tue 480-590 | CMSC 340 .02 · Lab | T · 08:00–09:50 | Mac · Dr. Smith",
    "Wed 480-530 | CMSC 161 .02 | MWF · 08:00–08:50 | Roddy 140 · Dr. Smith",
    "Wed 540-590 | CMSC 161 .01 | MWF · 09:00–09:50 | Roddy 140 · Dr. Smith",
    "Fri 480-530 | CMSC 161 .02 | MWF · 08:00–08:50 | Roddy 140 · Dr. Smith",
    "Fri 540-590 | CMSC 161 .01 | MWF · 09:00–09:50 | Roddy 140 · Dr. Smith",
    "Fri 840-890 | CMSC 340 .02 | MF · 14:00–14:50 | Roddy 147 · Dr. Smith",
  ]);
  // The online class runs to 20:30; like the website, its block stops at the grid's end.
  assert.deepEqual(blocksOf(pdf, "Dr. Brown"), [
    "Mon 600-650 | CMSC 453 .01 | MW · 10:00–10:50 | Roddy 147 · Dr. Brown",
    "Tue 1080-1200 | CMSC 110 .90 | T · 18:00–20:30 | Online · Dr. Brown",
    "Wed 600-650 | CMSC 453 .01 | MW · 10:00–10:50 | Roddy 147 · Dr. Brown",
    "Thu 960-1070 | CMSC 453 .01 · Lab | Th · 16:00–17:50 | Annex 12 · Dr. Brown",
  ]);
});

test("a faculty meeting without a room shows no room, and none is invented", () => {
  const { pdf, texts } = draw({ view: view(1, "faculty"), groupBy: "faculty" });

  assert.deepEqual(blocksOf(pdf, "Dr. Jones").slice(0, 2), [
    "Mon 600-675 | CMSC 101 .01 | MW · 10:00–11:15 | Dr. Jones",
    "Tue 660-735 | CMSC 162 .01 | TTh · 11:00–12:15 | Roddy 140 · Dr. Jones",
  ]);
  assert.ok(texts.includes("MW · 10:00–11:15"));
});

test("a specific faculty member: only that person is in the PDF", () => {
  const { pdf, texts } = draw({
    view: view(1, "faculty"),
    groupBy: "faculty",
    scope: "one",
    resourceKey: "faculty:Dr. Jones",
  });

  assert.deepEqual(pdf.sections.map((section) => section.name), ["Dr. Jones"]);
  assert.equal(pdf.filename, "schedule_1_faculty_dr_jones.pdf");
  assert.ok(texts.includes("Faculty member: Dr. Jones"));
  assert.ok(!texts.some((text) => text.includes("Dr. Smith") || text.includes("Dr. Brown")));
  assert.ok(texts.includes("CMSC 162") && !texts.includes("CMSC 161"));
});

// ------------------------------------------------------------------ which schedule

test("the selected schedule is the one exported", () => {
  const first = draw({ view: view(1, "faculty"), groupBy: "faculty" });
  const second = draw({ view: view(2, "faculty"), groupBy: "faculty" });

  assert.equal(second.pdf.filename, "schedule_2_faculty.pdf");
  assert.ok(second.texts.includes("Schedule 2 of 3"));
  assert.equal(second.pdf.subtitle, "Schedule 2 - Faculty Schedule");
  assert.deepEqual(second.pdf.sections.map((section) => section.name), ["Dr. Jones", "Dr. Smith"]);
  // In schedule 2, CMSC 161.01 is Dr. Jones's, in Roddy 147 on Tuesday and Thursday.
  assert.deepEqual(blocksOf(second.pdf, "Dr. Jones"), [
    "Tue 570-645 | CMSC 161 .01 | TTh · 09:30–10:45 | Roddy 147 · Dr. Jones",
    "Thu 570-645 | CMSC 161 .01 | TTh · 09:30–10:45 | Roddy 147 · Dr. Jones",
  ]);
  assert.notDeepEqual(blocksOf(first.pdf, "Dr. Jones"), blocksOf(second.pdf, "Dr. Jones"));
  assert.ok(!second.texts.includes("CMSC 453"));
});

test("the options for a specific resource come from the selected schedule only", () => {
  assert.deepEqual(
    resourceOptions(view(2, "room"), "room").map((option) => option.value),
    ["room:Roddy 140", "room:Roddy 147", "lab:Mac"],
  );
  assert.deepEqual(
    resourceOptions(view(2, "faculty"), "faculty"),
    [
      { value: "faculty:Dr. Jones", label: "Dr. Jones" },
      { value: "faculty:Dr. Smith", label: "Dr. Smith" },
    ],
  );
  assert.deepEqual(exportableGroups(view(3, "room"), "room"), []);
});

test("the dialog's review counts timetables and meetings", () => {
  const room = buildSchedulePdf({ view: view(1, "room"), groupBy: "room" });
  assert.deepEqual(describeSchedulePdf(room), { sections: 6, meetings: 19, paper: "US Letter" });
  const one = buildSchedulePdf({ view: view(1, "faculty"), groupBy: "faculty", scope: "one", resourceKey: "faculty:Dr. Smith", paper: "a4" });
  assert.deepEqual(describeSchedulePdf(one), { sections: 1, meetings: 9, paper: "A4" });
});

// ------------------------------------------------------------------ validation and empty cases

test("a missing room, lab, or faculty selection is reported in plain words", () => {
  expectError(() => buildSchedulePdf({ view: view(1, "room"), groupBy: "room", scope: "one" }), "missing_selection");
  assert.throws(
    () => buildSchedulePdf({ view: view(1, "room"), groupBy: "room", scope: "one", resourceKey: "" }),
    { message: "Choose a room or lab to export." },
  );
  assert.throws(
    () => buildSchedulePdf({ view: view(1, "faculty"), groupBy: "faculty", scope: "one" }),
    { message: "Choose a faculty member to export." },
  );
});

test("a resource that is not in the schedule is refused", () => {
  expectError(
    () => buildSchedulePdf({ view: view(2, "room"), groupBy: "room", scope: "one", resourceKey: "lab:Linux" }),
    "unknown_resource",
  );
  // "Online" is a group in the view, but it is not a room or a lab.
  expectError(
    () => buildSchedulePdf({ view: view(1, "room"), groupBy: "room", scope: "one", resourceKey: "online:Online" }),
    "unknown_resource",
  );
});

test("no schedules, a wrong grouping, and a wrong paper size are refused", () => {
  assert.throws(() => buildSchedulePdf({ view: null, groupBy: "room" }), {
    code: "no_schedules",
    message: NO_SCHEDULES_MESSAGE,
  });
  assert.equal(
    NO_SCHEDULES_MESSAGE,
    "No schedules are available to export. Generate or import a schedule first.",
  );
  expectError(() => buildSchedulePdf({ view: view(1, "room"), groupBy: "building" }), "invalid_grouping");
  expectError(() => buildSchedulePdf({ view: view(1, "room"), groupBy: "room", paper: "legal" }), "invalid_paper");
  expectError(() => buildSchedulePdf({ view: { ...view(1, "room"), number: 0 }, groupBy: "room" }), "invalid_schedule");
});

test("an empty schedule gets a clear message instead of a blank PDF", () => {
  const empty = { number: 4, count: 4, group: "faculty", totals: {}, groups: [] };
  assert.throws(() => buildSchedulePdf({ view: empty, groupBy: "faculty" }), {
    code: "empty",
    message: "Schedule 4 has no meetings, so there is nothing to export.",
  });
  // Schedule 3 is one online section: it has a faculty PDF but nothing by room or lab.
  assert.throws(() => buildSchedulePdf({ view: view(3, "room"), groupBy: "room" }), {
    code: "empty",
    message:
      "Schedule 3 has no meetings in a room or lab, so there is nothing to export by room and lab.",
  });
  assert.equal(buildSchedulePdf({ view: view(3, "faculty"), groupBy: "faculty" }).sections.length, 1);
});

test("malformed schedule data is refused with a message, not a crash", () => {
  const good = structuredClone(VIEWS[1].room);
  const cases = [
    "not a view",
    { ...good, groups: undefined },
    { ...good, groups: [null] },
    { ...good, groups: [{ kind: "room", meetings: [] }] },
    { ...good, groups: [{ name: "Roddy 140", kind: "room" }] },
    { ...good, groups: [{ name: "Roddy 140", kind: "room", meetings: [{ faculty: "Dr. Smith" }] }] },
    { ...good, groups: [{ name: "Roddy 140", kind: "room", meetings: ["CMSC 161"] }] },
    { ...good, group: "faculty" },
  ];
  for (const bad of cases) {
    expectError(() => buildSchedulePdf({ view: bad, groupBy: "room" }), "malformed");
  }
});

test("meetings the timetable can't show are listed under it, as the website's Table lists them", () => {
  const view1 = structuredClone(VIEWS[1].room);
  const room = view1.groups.find((group) => group.name === "Annex 12" && group.kind === "room");
  room.meetings.push(
    { course: "CMSC 499", course_id: "CMSC 499", section: "", faculty: null, room: "Annex 12", kind: "lecture" },
    { ...room.meetings[0], course: "CMSC 498.02", course_id: "CMSC 498", section: "02", day_number: 6, start: 600, end: 650 },
  );
  const { pdf, pages } = draw({ view: view1, groupBy: "room", scope: "one", resourceKey: "room:Annex 12" });
  const section = pdf.sections[0];

  assert.equal(section.unplacedText, "2 meetings have no usable day or time and aren't shown on the timetable:");
  assert.deepEqual(pdf.unplacedColumns, ["Course", "Section", "Type", "Faculty", "Room / lab", "Day", "Time"]);
  assert.deepEqual(section.unplaced, [
    ["CMSC 498", "02", "Lecture", LONG_NAME, "Annex 12", "Saturday", "10:00–10:50"],
    ["CMSC 499", "—", "Lecture", "—", "Annex 12", "—", "TBA"],
  ]);
  // The list doesn't fit under this full-height timetable, so it starts on the next page,
  // under the room's name again.
  assert.equal(pages.length, 2);
  const [first, second] = pages.map((page) => page.map((item) => item.text));
  const hours = pages[0].filter((item) => /^\d\d:00$/.test(item.text)).map((item) => item.y);
  assert.ok(hours[1] - hours[0] >= 34, "the timetable is not squeezed to make room");
  assert.ok(!first.includes("CMSC 499"));
  assert.ok(second.includes("Annex 12") && second.includes("1 section · 4 meetings (continued)"));
  assert.ok(second.includes(section.unplacedText));
  for (const value of ["Room / lab", "CMSC 499", "Saturday", "10:00–10:50", "TBA"]) {
    assert.ok(second.includes(value), `${value} is printed`);
  }
  // Both still count among the room's meetings, as on screen.
  assert.equal(section.summary, "1 section · 4 meetings");
});

test("one meeting the timetable can't show fits under it on the same page", () => {
  const view1 = structuredClone(VIEWS[1].room);
  const lab = view1.groups.find((group) => group.name === "Linux");
  lab.meetings.push({ course: "CMSC 499", course_id: "CMSC 499", section: "01", faculty: "Dr. Jones", lab: "Linux", kind: "lab" });
  const { pdf, pages } = draw({ view: view1, groupBy: "room", scope: "one", resourceKey: "lab:Linux" });

  assert.equal(pdf.sections[0].unplacedText, "1 meeting has no usable day or time and isn't shown on the timetable:");
  assert.equal(pages.length, 1);
  const texts = pages[0].map((item) => item.text);
  for (const value of ["W · 13:00–14:50", pdf.sections[0].unplacedText, "CMSC 499", "Linux", "TBA"]) {
    assert.ok(texts.includes(value), `${value} is printed`);
  }
});

// ------------------------------------------------------------------ layout

test("US Letter is the default paper and A4 is available, both landscape", () => {
  const letter = drawSchedulePdf(buildSchedulePdf({ view: view(1, "room"), groupBy: "room" }));
  const a4 = drawSchedulePdf(buildSchedulePdf({ view: view(1, "room"), groupBy: "room", paper: "a4" }));

  assert.deepEqual(
    [letter.internal.pageSize.getWidth(), letter.internal.pageSize.getHeight()],
    [792, 612],
  );
  assert.equal(Math.round(a4.internal.pageSize.getWidth()), 842);
  assert.equal(Math.round(a4.internal.pageSize.getHeight()), 595);
});

test("nothing is drawn outside the margins, and a long name wraps inside its block", () => {
  for (const paper of ["letter", "a4"]) {
    const pdf = buildSchedulePdf({
      view: view(1, "room"),
      groupBy: "room",
      scope: "one",
      resourceKey: "room:Annex 12",
      paper,
    });
    const doc = drawSchedulePdf(pdf, { now: NOW });
    const items = readPages(doc).flat();
    const texts = items.map((item) => item.text);

    // The name is too long for one line of its block, so it is split over several...
    assert.ok(!texts.some((text) => text.includes(LONG_NAME)));
    const starts = texts.flatMap((text, index) => (text.startsWith("Annex 12 · Dr. Max") ? [index] : []));
    assert.equal(starts.length, 2, `both blocks (Tuesday and Thursday) have the name on ${paper}`);
    // ...and every part of it is there.
    for (const start of starts) {
      let joined = texts[start];
      for (const text of texts.slice(start + 1)) {
        if (joined.length >= `Annex 12 · ${LONG_NAME}`.length) break;
        joined += joined.endsWith("-") ? text : ` ${text}`;
      }
      assert.equal(joined, `Annex 12 · ${LONG_NAME}`, `the whole name is printed on ${paper}`);
    }

    const pageWidth = doc.internal.pageSize.getWidth();
    const styles = Object.fromEntries(
      ["normal", "bold"].map((style) => [doc.internal.getFont("helvetica", style).id, style]),
    );
    for (const item of items) {
      assert.ok(item.x >= MARGIN - 0.01, `"${item.text}" starts left of the margin`);
      doc.setFont("helvetica", styles[item.font]).setFontSize(item.size);
      assert.ok(
        item.x + doc.getTextWidth(item.text) <= pageWidth - MARGIN + 0.5,
        `"${item.text}" runs past the right margin on ${paper}`,
      );
    }
  }
});

test("a long faculty name is printed whole at the top of its page", () => {
  const { pages } = draw({
    view: view(1, "faculty"),
    groupBy: "faculty",
    scope: "one",
    resourceKey: `faculty:${LONG_NAME}`,
  });
  assert.ok(pages[0].some((item) => item.text === LONG_NAME));
});

/** A schedule with `rooms` rooms of `count` meetings each, built from a real meeting. */
function bigView(rooms, count, { timed = true } = {}) {
  const sample = VIEWS[1].room.groups.find((group) => group.name === "Roddy 140").meetings[0];
  return {
    number: 1,
    count: 1,
    group: "room",
    totals: {},
    groups: Array.from({ length: rooms }, (_, r) => ({
      name: `Hall ${String(r + 1).padStart(2, "0")}`,
      kind: "room",
      sections: count,
      meeting_count: count,
      meetings: Array.from({ length: count }, (_, i) => ({
        ...sample,
        course: `CMSC ${100 + i}.01`,
        course_id: `CMSC ${100 + i}`,
        section: "01",
        day_number: timed ? (i % 5) + 1 : null,
        start: timed ? 480 + (i % 24) * 30 : null,
        end: timed ? 530 + (i % 24) * 30 : null,
      })),
    })),
  };
}

test("a busy schedule still gives one page per room, with every meeting on it", () => {
  const { pdf, pages } = draw({ view: bigView(3, 60), groupBy: "room" });

  assert.equal(pages.length, 3);
  for (const section of pdf.sections) {
    const blocks = section.days.flatMap((day) => day.blocks);
    assert.equal(blocks.length, 60, `${section.name} has a block per meeting`);
    assert.ok(blocks.every((block) => block.lane < block.lanes));
  }
  pages.forEach((page, index) => {
    const texts = page.map((item) => item.text);
    assert.ok(texts.includes(`Hall 0${index + 1}`));
    assert.ok(texts.includes(`Page ${index + 1} of 3`));
    assert.ok(texts.includes("Schedule 1 · Room / Lab"));
  });
});

test("a long list of meetings the timetable can't show continues on the next page", () => {
  const { pdf, pages } = draw({ view: bigView(2, 45, { timed: false }), groupBy: "room" });
  const texts = pages.map((page) => page.map((item) => item.text));

  assert.ok(pages.length >= 4, `expected the lists to run over, got ${pages.length} pages`);
  // Every meeting is printed exactly once, as a row of the list.
  const rows = texts.flat().filter((text) => /^CMSC \d+$/.test(text));
  assert.equal(rows.length, 90);
  assert.equal(pdf.sections.reduce((total, section) => total + section.unplaced.length, 0), 90);
  texts.forEach((page, index) => {
    // Every page is numbered and says whose it is; a continued one says so.
    assert.ok(page.includes(`Page ${index + 1} of ${pages.length}`));
    assert.ok(page.includes("Hall 01") || page.includes("Hall 02"), `page ${index + 1} has its room`);
    const listed = page.filter((text) => /^CMSC \d+$/.test(text)).length;
    if (listed) assert.ok(page.includes("Course") && page.includes("Room / lab"), "column headings");
  });
  assert.ok(texts.some((page) => page.includes("45 sections · 45 meetings (continued)")));
  // A list never starts alone at the bottom of a page: its first line has rows under it.
  texts.forEach((page) => {
    const intro = page.indexOf("45 meetings have no usable day or time and aren't shown on the timetable:");
    if (intro >= 0) assert.ok(page.slice(intro).some((text) => /^CMSC \d+$/.test(text)));
  });
});

test("characters the PDF font lacks are written in a plain form", () => {
  // The font has Windows-1252: dashes, curly quotes, and "…" are drawn as they are.
  assert.equal(pdfText("Café – Room “A”…"), "Café – Room “A”…");
  assert.equal(pdfText("Nguyễn"), "Nguyen");
  assert.equal(pdfText("张伟"), "??");
  assert.equal(pdfText(`non${String.fromCharCode(0x2011)}breaking${String.fromCharCode(0xa0)}space`), "non-breaking space");
  assert.equal(pdfText(null), "");
});

// ------------------------------------------------------------------ read-only

test("building and drawing a PDF never changes the schedule data", () => {
  for (const group of ["room", "faculty"]) {
    const original = structuredClone(VIEWS[1][group]);
    const frozen = view(1, group); // deep-frozen: any write would throw
    const pdf = buildSchedulePdf({ view: frozen, groupBy: group });
    createSchedulePdfFile(pdf, { now: NOW });
    assert.deepEqual(frozen, original);
  }
});

test("the same choices always give the same document", () => {
  const options = { view: view(1, "room"), groupBy: "room" };
  assert.deepEqual(buildSchedulePdf(options), buildSchedulePdf(options));
  const a = drawSchedulePdf(buildSchedulePdf(options), { now: NOW });
  const b = drawSchedulePdf(buildSchedulePdf(options), { now: NOW });
  assert.deepEqual(readPages(a), readPages(b));
});

// ------------------------------------------------------------------ saving

test("exporting saves a real PDF under the descriptive name", async () => {
  const saved = [];
  const result = await exportSchedulePdf(
    { view: view(1, "faculty"), groupBy: "faculty", scope: "one", resourceKey: "faculty:Dr. Smith" },
    {
      save: async (file) => {
        saved.push(file);
        return { name: file.suggestedName, method: "download" };
      },
    },
  );

  assert.deepEqual(result, { name: "schedule_1_faculty_dr_smith.pdf", method: "download" });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].type, "application/pdf");
  const bytes = Buffer.from(saved[0].content);
  assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok(bytes.includes("%%EOF"));
  assert.ok(bytes.includes("(Dr. Smith) Tj"));
  assert.ok(bytes.length > 3000);
});

test("cancelling the Save As dialog is not an error", async () => {
  const result = await exportSchedulePdf(
    { view: view(1, "room"), groupBy: "room" },
    { save: async () => null },
  );
  assert.equal(result, null);
});

test("a failure while making or saving the PDF is reported and leaves the schedule alone", async () => {
  const frozen = view(1, "room");
  const original = structuredClone(VIEWS[1].room);
  let saves = 0;
  const save = async () => {
    saves += 1;
  };

  // Drawing fails: nothing is saved.
  await assert.rejects(
    exportSchedulePdf({ view: frozen, groupBy: "room" }, {
      save,
      draw: () => {
        throw new Error("out of memory");
      },
    }),
    { message: "out of memory" },
  );
  assert.equal(saves, 0);
  // Saving fails (the browser refuses the download or the disk is full).
  await assert.rejects(
    exportSchedulePdf({ view: frozen, groupBy: "room" }, {
      save: async () => {
        throw new DOMException("The request is not allowed", "NotAllowedError");
      },
    }),
    { name: "NotAllowedError" },
  );
  // Incomplete choices fail before anything is drawn or saved.
  await assert.rejects(
    exportSchedulePdf({ view: frozen, groupBy: "room", scope: "one" }, { save }),
    { code: "missing_selection" },
  );
  assert.equal(saves, 0);
  assert.deepEqual(frozen, original);
  assert.equal(
    FAILED_MESSAGE,
    "PDF export failed. Your existing schedule has not been changed. Please try again.",
  );
});

// ------------------------------------------------------------------ JSON and CSV still save

/** Run `action` with just enough of a browser for saveFile()'s download path. */
async function withFakeBrowser(action) {
  const downloads = [];
  const blobs = [];
  const saved = { window: globalThis.window, document: globalThis.document, createObjectURL: URL.createObjectURL };
  globalThis.window = {};
  globalThis.document = {
    createElement: () => ({ click() { downloads.push({ name: this.download, href: this.href }); }, remove() {} }),
    body: { append() {} },
  };
  URL.createObjectURL = (blob) => {
    blobs.push(blob);
    return `blob:test/${blobs.length}`;
  };
  try {
    await action();
  } finally {
    globalThis.window = saved.window;
    globalThis.document = saved.document;
    URL.createObjectURL = saved.createObjectURL;
  }
  return { downloads, blobs };
}

test("JSON and CSV files are still saved as UTF-8 text, and a PDF as bytes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); // saveFile() releases its URL after 10 s
  const json = JSON.stringify([[{ course: "CMSC 161.01", faculty: "Zoë" }]]);
  const csv = "CMSC 161.01,Zoë,Roddy 140,None,MON 09:00-09:50\n";
  const pdf = createSchedulePdfFile(buildSchedulePdf({ view: view(1, "room"), groupBy: "room" }));
  const results = [];

  const { downloads, blobs } = await withFakeBrowser(async () => {
    results.push(await saveFile({ suggestedName: "schedules.json", content: json }));
    results.push(await saveFile({ suggestedName: "schedules.csv", content: csv, type: "text/csv" }));
    results.push(await saveFile({ suggestedName: pdf.filename, content: pdf.content, type: "application/pdf" }));
  });

  assert.deepEqual(results, [
    { name: "schedules.json", method: "download" },
    { name: "schedules.csv", method: "download" },
    { name: "schedule_1_room_lab.pdf", method: "download" },
  ]);
  assert.deepEqual(downloads.map((download) => download.name), [
    "schedules.json",
    "schedules.csv",
    "schedule_1_room_lab.pdf",
  ]);
  assert.deepEqual(blobs.map((blob) => blob.type), [
    "application/json;charset=utf-8",
    "text/csv;charset=utf-8",
    "application/pdf",
  ]);
  assert.equal(await blobs[0].text(), json);
  assert.equal(await blobs[1].text(), csv);
  assert.deepEqual(new Uint8Array(await blobs[2].arrayBuffer()), new Uint8Array(pdf.content));
});

test("the Save As dialog is offered PDF as the file type where the browser has one", async () => {
  const asked = [];
  const written = [];
  const saved = globalThis.window;
  globalThis.window = {
    showSaveFilePicker: async (options) => {
      asked.push(options);
      return {
        name: "my schedule.pdf",
        createWritable: async () => ({ write: async (blob) => written.push(blob), close: async () => {} }),
      };
    },
  };
  try {
    const result = await exportSchedulePdf({ view: view(1, "room"), groupBy: "room" });
    assert.deepEqual(result, { name: "my schedule.pdf", method: "picker" });
  } finally {
    globalThis.window = saved;
  }
  assert.equal(asked[0].suggestedName, "schedule_1_room_lab.pdf");
  assert.deepEqual(asked[0].types, [{ description: "PDF document", accept: { "application/pdf": [".pdf"] } }]);
  assert.equal(written[0].type, "application/pdf");
  assert.equal(Buffer.from(await written[0].arrayBuffer()).subarray(0, 5).toString("latin1"), "%PDF-");
});
