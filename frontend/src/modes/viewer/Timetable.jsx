/**
 * Weekly timetable: one column per day, events positioned by their times.
 * Overlapping events (common in the faculty view or when a schedule has a
 * conflict) are placed side by side in lanes.
 */
import { DAYS, END_HOUR, START_HOUR, formatMinutes } from "./scheduleData.js";

// px per hour; it's all inline. 72 gives a 50-minute class (60px) room for its three lines.
const HOUR_HEIGHT = 72;
const DAY_START = START_HOUR * 60;
const DAY_END = END_HOUR * 60;

/** Return whether a weekday event has a positive duration overlapping the visible hours. */
function isPlaceable(event) {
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
 */
function layoutDay(events) {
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

/** Compute a lane’s position and size, clipping the event to the visible hours. */
function eventStyle({ event, lane, lanes }) {
  const start = Math.max(event.start, DAY_START);
  const end = Math.min(event.end, DAY_END);
  return {
    top: ((start - DAY_START) / 60) * HOUR_HEIGHT,
    height: ((end - start) / 60) * HOUR_HEIGHT,
    left: `calc(${(lane / lanes) * 100}% + 3px)`,
    width: `calc(${100 / lanes}% - 6px)`,
  };
}

/**
 * Render weekday events in overlap lanes and report meetings outside the visible grid.
 * Each block shows the course and section, the days and time it meets, and the room
 * and instructor, whichever way the viewer is grouped.
 */
export default function Timetable({ events }) {
  const hours = [];
  for (let hour = START_HOUR; hour < END_HOUR; hour += 1) hours.push(hour);

  const placeable = events.filter(isPlaceable);
  const unplaced = events.length - placeable.length;

  return (
    <>
      <div className="timetable">
        <div className="timetable__grid">
          <div className="timetable__head">
            <div />
            {DAYS.map((day) => (
              <div key={day} className="timetable__day-name">
                {day}
              </div>
            ))}
          </div>

          <div className="timetable__body">
            <div className="timetable__times">
              {hours.map((hour) => (
                <div key={hour} className="timetable__time" style={{ height: HOUR_HEIGHT }}>
                  {String(hour).padStart(2, "0")}:00
                </div>
              ))}
            </div>

            {DAYS.map((day) => (
              <div
                key={day}
                className="timetable__column"
                style={{
                  height: hours.length * HOUR_HEIGHT,
                  backgroundSize: `100% ${HOUR_HEIGHT}px`,
                }}
              >
                {layoutDay(placeable.filter((event) => event.day === day)).map((item) => {
                  const { event } = item;
                  const time = `${formatMinutes(event.start)}–${formatMinutes(event.end)}`;
                  const when = [event.days, time].filter(Boolean).join(" · ");
                  const where = [event.place, event.faculty].filter(Boolean).join(" · ");
                  const classroom = event.classroom ? `Classroom: ${event.classroom}` : "";
                  const name = `${event.courseId}.${event.sectionId}${event.isLab ? " Lab" : ""}`;

                  return (
                    <div
                      key={event.id}
                      className={`timetable__event${event.isLab ? " timetable__event--lab" : ""}`}
                      style={eventStyle(item)}
                      title={[name, when, where].filter(Boolean).join("\n")}
                    >
                      <strong className="timetable__course">
                        {event.courseId}
                        {event.sectionId && (
                          <span className="timetable__section"> .{event.sectionId}</span>
                        )}
                        {event.isLab && <span className="timetable__kind"> · Lab</span>}
                      </strong>
                      <span className="timetable__detail timetable__when">{when}</span>
                      {where && <span className="timetable__detail">{where}</span>}
                      {classroom && <span className="timetable__detail">{classroom}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {unplaced > 0 && (
        <p className="muted">
          {unplaced === 1 ? "1 meeting has" : `${unplaced} meetings have`} no usable day or
          time and {unplaced === 1 ? "isn't" : "aren't"} shown on the timetable. Switch to
          Table to see {unplaced === 1 ? "it" : "them"}.
        </p>
      )}
    </>
  );
}