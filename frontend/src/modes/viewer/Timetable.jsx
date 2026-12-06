/**
 * Weekly timetable: one column per day, events positioned by their times.
 * Overlapping events (common in the faculty view or when a schedule has a
 * conflict) are placed side by side in lanes.
 */
import {
  DAYS,
  END_HOUR,
  START_HOUR,
  eventLines,
  isPlaceable,
  layoutDay,
  visibleSpan,
} from "./scheduleData.js";

// px per hour; it's all inline. 72 gives a 50-minute class (60px) room for its three lines.
const HOUR_HEIGHT = 72;
const DAY_START = START_HOUR * 60;

/** Compute a lane’s position and size, clipping the event to the visible hours. */
function eventStyle({ event, lane, lanes }) {
  const { start, end } = visibleSpan(event);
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
                  const { name, when, where } = eventLines(event);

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