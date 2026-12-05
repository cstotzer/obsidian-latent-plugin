// A recording stand-in for a `Log` (src/core/diagnostics/logger.ts): keeps level, message and
// details of every call, for tests of log points.
function recordingLog() {
  const entries = [];
  const log = {};
  for (const level of ['error', 'warn', 'info', 'debug']) {
    log[level] = (message, ...details) => entries.push({ level, message, details });
  }
  return { log, entries };
}

module.exports = { recordingLog };
