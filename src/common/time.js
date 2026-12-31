/** The organisation runs on India time, whatever timezone the server uses. */
const IST_OFFSET = '+05:30';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 'YYYY-MM-DD' for the given instant, in India. */
const istDate = (instant = new Date()) => new Date(instant.getTime() + 330 * MINUTE).toISOString().slice(0, 10);

/** Instant for a calendar date and wall-clock time in India. */
const istInstant = (date, time) => new Date(`${date}T${time}${IST_OFFSET}`);

const ISO_DATE_TIME =
    /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:\s?(Z|[+-]\d{2}:?\d{2}))?)?$/;

/** Parse an ISO 8601 date or timestamp; one without an offset is India time. Null when invalid. */
function parseIstDateTime(value) {
    const match = ISO_DATE_TIME.exec(value.trim());
    if (!match) return null;
    const [, yearText, monthText, dayText, hourText = '00', minuteText = '00', secondText = '00', fracText = '', offsetText] = match;
    const [year, month, day] = [Number(yearText), Number(monthText), Number(dayText)];
    const [hour, minute, second] = [Number(hourText), Number(minuteText), Number(secondText)];

    // Verify calendar date and clock bounds so V8 never rolls over dates like 2026-02-31.
    const calendarCheck = new Date(Date.UTC(year, month - 1, day));
    if (
        calendarCheck.getUTCFullYear() !== year ||
        calendarCheck.getUTCMonth() !== month - 1 ||
        calendarCheck.getUTCDate() !== day ||
        hour > 23 ||
        minute > 59 ||
        second > 59
    ) {
        return null;
    }

    let offset = IST_OFFSET;
    if (offsetText) {
        if (offsetText.toUpperCase() === 'Z') {
            offset = 'Z';
        } else {
            const normalized = offsetText.includes(':') ? offsetText : `${offsetText.slice(0, 3)}:${offsetText.slice(3)}`;
            const [oh, om] = normalized.slice(1).split(':').map(Number);
            if (oh > 23 || om > 59) return null;
            offset = normalized;
        }
    }

    const ms = fracText ? `.${fracText.padEnd(3, '0').slice(0, 3)}` : '';
    const parsed = new Date(`${yearText}-${monthText}-${dayText}T${hourText}:${minuteText}:${secondText}${ms}${offset}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

module.exports = { MINUTE, HOUR, DAY, istDate, istInstant, parseIstDateTime };
