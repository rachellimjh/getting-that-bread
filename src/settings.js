// Reads the settings stored in Apps Script's Script Properties. Pure: takes a plain object.

function requiredSetting(props, key) {
  const value = (props[key] || '').trim();
  if (!value) {
    throw new Error(`Missing setting ${key}. Add it in the Apps Script project settings.`);
  }
  return value;
}

// "2026-09-01" -> Date at that day (UTC). Rejects anything that is not a real date in that form.
function parseStartDate(text) {
  const date = new Date(text);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || isNaN(date) || date.toISOString().slice(0, 10) !== text) {
    throw new Error(`START_DATE must be a real date written YYYY-MM-DD, got "${text}".`);
  }
  return date;
}

function readSettings(props) {
  return {
    deepseekKey: requiredSetting(props, 'DEEPSEEK_API_KEY'),
    typesafeKey: requiredSetting(props, 'TYPESAFE_API_KEY'),
    tabName: requiredSetting(props, 'TAB_NAME'),
    startDate: parseStartDate(requiredSetting(props, 'START_DATE')),
    preview: (props.PREVIEW || '').trim() === 'true',
  };
}

// Starting values from the design; tune them on real emails (Task 14).
function thresholds() {
  return { confirmYes: 0.8, confirmNo: 0.3, matchConfidence: 0.8, matchExists: 0.7 };
}

if (typeof module !== 'undefined') {
  module.exports = { readSettings, thresholds };
}
