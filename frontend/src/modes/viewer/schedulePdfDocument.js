/**
 * Draws a schedule PDF from the description built in schedulePdf.js, with jsPDF and
 * jspdf-autotable. This is the only file that imports them, and the viewer loads it on
 * the first export, so the libraries are not part of the page's first download.
 *
 * Each room, lab, or faculty member gets a landscape page that looks like the Schedule
 * Viewer's timetable on the website:
 * - The name in bold with "3 sections · 9 meetings" beside it and the Lecture / Lab
 *   meeting legend on the right, as above the timetable on screen.
 * - A rounded box with Monday–Friday across the top and 08:00–19:00 down the side, a rule
 *   at every hour, and a block for each meeting at its time: light blue for a lecture,
 *   light green for a lab meeting, in the website's colors (src/styles/tokens.css, light
 *   theme). Meetings at the same time share the column side by side, as on screen.
 * - Each block shows the course with its section (".01", and "· Lab" for a lab), the days
 *   and time ("MWF · 08:00–08:50"), and the room and instructor. A line too long for its
 *   block wraps when the block has room, and otherwise ends in "…", as on screen.
 * - Meetings the timetable can't show (no weekday or time) are listed under it in the
 *   website's Table columns, so nothing is left out of the PDF.
 * - A small line at the top of every page says which schedule this is; "Page 1 of 3" is
 *   at the bottom.
 *
 * Text is drawn with the PDF's built-in Helvetica, which covers Western European
 * characters. Other characters are written in their closest plain form (see pdfText).
 */
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";

import { DAYS, END_HOUR, START_HOUR } from "./scheduleData.js";

const MARGIN = 36; // 0.5 in, in points
const TIME_COLUMN = 44; // the hour labels down the left
const HEAD_HEIGHT = 22; // the row of day names
const MAX_HOUR_HEIGHT = 40;
// Tall enough for a 50-minute class to show all three of its lines, as on screen.
const MIN_HOUR_HEIGHT = 34;
const LINE_GAP = 8.4; // between the lines of a block
const BOTTOM_SPACE = 10; // between the content and the footer's margin

/** The website's light-theme colors (src/styles/tokens.css), as RGB. */
const COLORS = {
  ink: [27, 28, 30], // --ink
  ink2: [74, 76, 80], // --ink-2
  muted: [117, 119, 123], // --muted
  line: [226, 226, 221], // --line
  surface3: [238, 238, 234], // --surface-3
  lectureBg: [231, 239, 251], // --event-lecture-bg
  lectureLine: [169, 193, 234], // --event-lecture-line
  labBg: [230, 244, 234], // --event-lab-bg
  labLine: [163, 210, 177], // --event-lab-line
  infoBg: [228, 240, 255], // --accent-soft
  infoInk: [21, 77, 140], // --accent-strong
  successBg: [231, 247, 233], // --success-soft
  successInk: [11, 93, 42], // --success
};

/** The badge beside the name, as on the website's room, lab, and faculty cards. */
const BADGES = {
  Room: { fill: COLORS.surface3, text: COLORS.ink2 },
  Lab: { fill: COLORS.successBg, text: COLORS.successInk },
  Faculty: { fill: COLORS.infoBg, text: COLORS.infoInk },
};

/**
 * Characters the built-in font can draw beyond Latin-1: the rest of Windows-1252, which
 * includes the en dash in "08:00–08:50", curly quotes, and the ellipsis.
 */
const WIN_ANSI_EXTRAS = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

/** Characters with a plain stand-in, as [pattern, replacement]. */
const PLAIN_PUNCTUATION = [
  [/[\u2010-\u2012\u2015]/g, "-"], // hyphens and dashes the font lacks
  [/\u00a0/g, " "], // no-break space
];

/**
 * Text the built-in font can draw. Hyphens the font lacks become plain ones, and a letter
 * the font lacks loses its accent (a Vietnamese "e" with two marks becomes "e") or,
 * failing that, becomes "?".
 */
export function pdfText(value) {
  let text = String(value ?? "");
  for (const [pattern, plain] of PLAIN_PUNCTUATION) text = text.replace(pattern, plain);
  return [...text]
    .map((char) => {
      if (/[\t\n\r -\u00ff]/.test(char) || WIN_ANSI_EXTRAS.includes(char)) return char;
      const unaccented = char.normalize("NFKD").replace(/\p{M}/gu, "");
      return /^[ -\u00ff]+$/.test(unaccented) ? unaccented : "?";
    })
    .join("");
}

/** "November 13, 2026 at 10:13 AM", the same on every machine. */
function formatGenerated(date) {
  return (
    date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) +
    " at " +
    date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  );
}

// ------------------------------------------------------------------ small drawing helpers

function font(doc, style, size, color) {
  doc.setFont("helvetica", style).setFontSize(size).setTextColor(...color);
}

/** `text` cut to `width` with "…" at the end, or "" when not even that fits. */
function clip(doc, text, width) {
  if (doc.getTextWidth(text) <= width) return text;
  let end = text.length;
  while (end > 0 && doc.getTextWidth(`${text.slice(0, end).trimEnd()}…`) > width) end -= 1;
  return end > 0 ? `${text.slice(0, end).trimEnd()}…` : "";
}

/**
 * Draw pieces of text one after another on a line, each in its own style, stopping with
 * "…" where the line runs out of `width`. Returns the x where the line ended.
 */
function drawRun(doc, pieces, x, y, width) {
  let used = 0;
  for (const { text, style, size, color } of pieces) {
    if (!text) continue;
    font(doc, style, size, color);
    const room = width - used;
    const fitted = clip(doc, text, room);
    if (fitted) doc.text(fitted, x + used, y);
    used += doc.getTextWidth(fitted);
    if (fitted !== text) break;
  }
  return x + used;
}

/**
 * `text` as lines at most `width` wide: broken between words, and a word too long for a
 * line after its dashes ("Featherstonehaugh-" / "Montgomery"; "08:00–" / "08:50"), and
 * only then wherever the line runs out.
 */
function wrap(doc, text, width) {
  const tokens = [];
  text.split(" ").forEach((word, index) => {
    const pieces =
      doc.getTextWidth(word) <= width
        ? [word]
        : word.split(/(?<=[-\u2013])/).flatMap((piece) =>
            doc.getTextWidth(piece) <= width ? [piece] : doc.splitTextToSize(piece, width),
          );
    pieces.forEach((piece, at) => tokens.push({ text: piece, glue: index && !at ? " " : "" }));
  });
  const lines = [];
  for (const { text: piece, glue } of tokens) {
    const last = lines.length - 1;
    if (last >= 0 && doc.getTextWidth(lines[last] + glue + piece) <= width) {
      lines[last] += glue + piece;
    } else {
      lines.push(piece);
    }
  }
  return lines;
}

/** A filled, outlined rounded rectangle. */
function box(doc, x, y, w, h, radius, fill, line, lineWidth = 0.75) {
  doc.setLineWidth(lineWidth).setDrawColor(...line).setFillColor(...fill);
  doc.roundedRect(x, y, w, h, radius, radius, "FD");
}

// ------------------------------------------------------------------ page parts

/** The line at the top of every page, and the name with its badge, summary and legend. */
function drawPageHeader(doc, pdf, section, page, continued) {
  const { left, right, generated } = page;
  const width = right - left;

  // "Dr. ZImpasta Course Schedule · Schedule 1 of 3 · Room / Lab · All rooms and labs (6)"
  // on the left, when it was made on the right.
  const metaY = MARGIN + 6;
  font(doc, "normal", 7.5, COLORS.muted);
  const madeText = `Generated ${generated}`;
  const madeWidth = doc.getTextWidth(madeText);
  doc.text(madeText, right, metaY, { align: "right" });
  const pieces = [];
  pdf.header.forEach((part, index) => {
    if (index) pieces.push({ text: " · ", style: "normal", size: 7.5, color: COLORS.muted });
    pieces.push({ text: pdfText(part), style: "normal", size: 7.5, color: COLORS.muted });
  });
  drawRun(doc, pieces, left, metaY, width - madeWidth - 16);

  // The legend, right-aligned on the name's line: a swatch and a word for each kind.
  const titleY = MARGIN + 28;
  font(doc, "normal", 8, COLORS.muted);
  const legend = [
    { label: "Lab meeting", fill: COLORS.labBg, line: COLORS.labLine },
    { label: "Lecture", fill: COLORS.lectureBg, line: COLORS.lectureLine },
  ];
  let legendX = right;
  for (const item of legend) {
    doc.text(item.label, legendX, titleY, { align: "right" });
    legendX -= doc.getTextWidth(item.label) + 5;
    box(doc, legendX - 8, titleY - 7, 8, 8, 1.5, item.fill, item.line, 0.6);
    legendX -= 8 + 12;
  }
  const room = legendX - left - 8;

  // The name (smaller if it is long), its badge, then "3 sections · 9 meetings".
  const name = pdfText(section.name);
  let size = 15;
  font(doc, "bold", size, COLORS.ink);
  const nameRoom = room * 0.75;
  while (size > 10 && doc.getTextWidth(name) > nameRoom) {
    size -= 0.5;
    doc.setFontSize(size);
  }
  let x = drawRun(doc, [{ text: name, style: "bold", size, color: COLORS.ink }], left, titleY, nameRoom);

  const badge = BADGES[section.type] ?? BADGES.Room;
  font(doc, "bold", 6.5, badge.text);
  const badgeText = section.type.toUpperCase();
  const badgeWidth = doc.getTextWidth(badgeText) + 8;
  if (x + 8 + badgeWidth < left + room) {
    x += 8;
    doc.setFillColor(...badge.fill);
    doc.roundedRect(x, titleY - 8.5, badgeWidth, 11, 2, 2, "F");
    doc.text(badgeText, x + 4, titleY - 0.8);
    x += badgeWidth;
  }

  const summary = continued ? `${section.summary} (continued)` : section.summary;
  drawRun(
    doc,
    [{ text: pdfText(summary), style: "normal", size: 9, color: COLORS.muted }],
    x + 8,
    titleY,
    left + room - x - 8,
  );
}

/** "Schedule 1 · Room / Lab" and "Page 1 of 3" at the bottom of every page. */
function drawFooters(doc, pdf, page) {
  const pages = doc.getNumberOfPages();
  for (let number = 1; number <= pages; number += 1) {
    doc.setPage(number);
    font(doc, "normal", 8, COLORS.muted);
    const pageText = `Page ${number} of ${pages}`;
    const y = page.height - 22;
    doc.text(pageText, page.right, y, { align: "right" });
    doc.text(clip(doc, pdfText(pdf.footer), page.right - page.left - doc.getTextWidth(pageText) - 16), page.left, y);
  }
}

/**
 * The lines of a block: the course line, then the days and time, then the room and
 * instructor. A line that is too wide wraps onto the next while the block has room; the
 * last line that fits ends in "…" if there is more.
 */
function drawBlockText(doc, block, x, y, width, height) {
  const firstBaseline = y + 9;
  const lastBaseline = y + height - 2.4; // keep descenders inside the block
  if (firstBaseline > lastBaseline) return;
  const lineCount = Math.floor((lastBaseline - firstBaseline) / LINE_GAP) + 1;

  drawRun(
    doc,
    [
      { text: pdfText(block.course), style: "bold", size: 7.5, color: COLORS.ink },
      { text: block.section ? ` ${pdfText(block.section)}` : "", style: "normal", size: 7.5, color: COLORS.muted },
      { text: block.kind ? ` · ${block.kind}` : "", style: "normal", size: 7.5, color: COLORS.muted },
    ],
    x,
    firstBaseline,
    width,
  );

  // The rest, wrapped to the block's width, as many lines as fit. A line cut short
  // where its text carries on ends in "…"; a line that is only hidden is left off, as
  // the website does.
  font(doc, "normal", 7, COLORS.ink2);
  const lines = [block.when, block.where]
    .filter(Boolean)
    .flatMap((text, source) =>
      wrap(doc, pdfText(text), width).map((line) => ({ line, source })),
    );
  const shown = lines.slice(0, lineCount - 1);
  shown.forEach(({ line, source }, index) => {
    const next = lines[index + 1];
    const cut = index === shown.length - 1 && next && next.source === source;
    doc.text(clip(doc, cut ? `${line}…` : line, width), x, firstBaseline + LINE_GAP * (index + 1));
  });
}

/** The timetable box: day names, hour labels and rules, and a block per meeting. */
function drawTimetable(doc, section, page, top, hourHeight) {
  const { left, right } = page;
  const hours = END_HOUR - START_HOUR;
  const bodyTop = top + HEAD_HEIGHT;
  const bottom = bodyTop + hours * hourHeight;
  const columnWidth = (right - left - TIME_COLUMN) / DAYS.length;
  const columnX = (index) => left + TIME_COLUMN + index * columnWidth;

  // The box, the rule under the day names, and the rules between the days.
  box(doc, left, top, right - left, bottom - top, 5, [255, 255, 255], COLORS.line);
  doc.setDrawColor(...COLORS.line).setLineWidth(0.75);
  doc.line(left, bodyTop, right, bodyTop);
  DAYS.forEach((_, index) => doc.line(columnX(index), top, columnX(index), bottom));

  // Day names across the top.
  font(doc, "bold", 8.5, COLORS.ink);
  DAYS.forEach((day, index) => doc.text(day, columnX(index) + 8, top + 14.5));

  // An hour label and a rule at the top of every hour.
  for (let hour = 0; hour < hours; hour += 1) {
    const y = bodyTop + hour * hourHeight;
    if (hour) {
      doc.setDrawColor(...COLORS.line).setLineWidth(0.5);
      doc.line(left + TIME_COLUMN, y, right, y);
    }
    font(doc, "normal", 7.5, COLORS.muted);
    doc.text(`${String(START_HOUR + hour).padStart(2, "0")}:00`, left + 7, y + 9.5);
  }

  // The meetings, placed by time, side by side when they overlap.
  const dayStart = START_HOUR * 60;
  section.days.forEach(({ blocks }, index) => {
    for (const block of blocks) {
      const laneWidth = columnWidth / block.lanes;
      const x = columnX(index) + block.lane * laneWidth + 2.25;
      const y = bodyTop + ((block.start - dayStart) / 60) * hourHeight;
      const width = laneWidth - 4.5;
      const height = ((block.end - block.start) / 60) * hourHeight;
      const colors = block.isLab
        ? { fill: COLORS.labBg, line: COLORS.labLine }
        : { fill: COLORS.lectureBg, line: COLORS.lectureLine };
      box(doc, x, y, width, height, 3.5, colors.fill, colors.line, 0.6);
      drawBlockText(doc, block, x + 5, y, width - 9, height);
    }
  });
  return bottom;
}

/** Heights of the notes, and of the "not on the timetable" list, under a timetable. */
function extrasHeight(doc, section, width) {
  font(doc, "normal", 8, COLORS.muted);
  let notes = 0;
  for (const note of section.notes) notes += doc.splitTextToSize(pdfText(note), width).length * 10;
  let list = 0;
  if (section.unplaced.length) {
    list += doc.splitTextToSize(pdfText(section.unplacedText), width).length * 10 + 4;
    list += (section.unplaced.length + 1) * 17; // the table's heading row and rows
  }
  return { notes, list };
}

/** One page (or more, if the list under the timetable is long) for a resource. */
function drawSection(doc, pdf, section, page) {
  const { left, right } = page;
  const width = right - left;
  const top = MARGIN + 38;
  const bottom = page.height - MARGIN - BOTTOM_SPACE;
  const hours = END_HOUR - START_HOUR;

  drawPageHeader(doc, pdf, section, page, false);

  // The timetable takes the page, less what goes under it: the notes, and the list of
  // meetings it can't show if that fits too. A list that doesn't fit starts on the next
  // page, and the timetable keeps its full height.
  const free = bottom - top - HEAD_HEIGHT - 12;
  const extras = extrasHeight(doc, section, width);
  const fits = (free - extras.notes - extras.list) / hours >= MIN_HOUR_HEIGHT;
  const below = extras.notes + (fits ? extras.list : 0);
  const hourHeight = Math.max(MIN_HOUR_HEIGHT, Math.min(MAX_HOUR_HEIGHT, (free - below) / hours));
  let y = drawTimetable(doc, section, page, top, hourHeight) + 12;

  font(doc, "normal", 8, COLORS.muted);
  for (const note of section.notes) {
    const lines = doc.splitTextToSize(pdfText(note), width);
    doc.text(lines, left, y + 6);
    y += lines.length * 10;
  }

  if (!section.unplaced.length) return;
  // The list starts on the next page unless all of it fits here.
  const intro = doc.splitTextToSize(pdfText(section.unplacedText), width);
  if (!fits || y + intro.length * 10 + 4 + 2 * 17 > bottom) {
    doc.addPage();
    drawPageHeader(doc, pdf, section, page, true);
    y = top;
  }
  font(doc, "normal", 8, COLORS.ink2);
  doc.text(intro, left, y + 6);
  y += intro.length * 10 + 4;

  // The website's Table view, for the meetings the timetable can't show.
  const firstPage = doc.getCurrentPageInfo().pageNumber;
  autoTable(doc, {
    startY: y,
    margin: { top, right: MARGIN, bottom: MARGIN + BOTTOM_SPACE, left: MARGIN },
    tableWidth: width,
    theme: "plain",
    showHead: "everyPage",
    rowPageBreak: "avoid",
    head: [pdf.unplacedColumns.map(pdfText)],
    body: section.unplaced.map((row) => row.map(pdfText)),
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: { top: 3.5, right: 6, bottom: 3.5, left: 6 },
      textColor: COLORS.ink,
      lineColor: COLORS.line,
      lineWidth: { bottom: 0.5 },
      overflow: "linebreak",
      valign: "top",
    },
    headStyles: { textColor: COLORS.muted, fontStyle: "bold" },
    didDrawPage() {
      // A list that runs onto another page gets the page's header again.
      if (doc.getCurrentPageInfo().pageNumber > firstPage) {
        drawPageHeader(doc, pdf, section, page, true);
      }
    },
  });
}

// ------------------------------------------------------------------ the document

/**
 * Draw `pdf` (from buildSchedulePdf) and return the jsPDF document. `now` is printed as
 * the "Generated" time.
 */
export function drawSchedulePdf(pdf, { now = new Date() } = {}) {
  const doc = new jsPDF({ unit: "pt", format: pdf.paper, orientation: "landscape" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const page = { left: MARGIN, right: width - MARGIN, height, generated: formatGenerated(now) };
  doc.setProperties({ title: pdfText(`${pdf.title}: ${pdf.subtitle}`), creator: "Dr. ZImpasta" });

  pdf.sections.forEach((section, index) => {
    if (index) doc.addPage();
    drawSection(doc, pdf, section, page);
  });
  drawFooters(doc, pdf, page);
  return doc;
}

/** The finished file: `{ filename, content }` with `content` the PDF's bytes. */
export function createSchedulePdfFile(pdf, options) {
  return { filename: pdf.filename, content: drawSchedulePdf(pdf, options).output("arraybuffer") };
}
